import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import {
  resolveContainedDirectory,
  shouldIgnoreDir,
  toProjectRelative,
} from '@jarvis/project-sandbox';
import { detectBinary } from './read-file.js';
import type { RegisteredTool } from './types.js';

const DEFAULT_MAX_MATCHES = 50;
const DEFAULT_MAX_FILE_BYTES = 256 * 1024;

export const SearchTextInputSchema = z.object({
  query: z.string().min(1).max(500),
  path: z.string().min(1).default('.'),
  // Optional filename/path filter. A slash-free pattern like "*.ts" matches that
  // filename at ANY depth; a pattern containing a slash (e.g. "src/**") anchors
  // to a directory from the project root. `*` matches any chars except `/`;
  // `**` matches across `/`.
  glob: z.string().min(1).max(200).optional(),
  maxMatches: z.number().int().min(1).max(500).default(DEFAULT_MAX_MATCHES),
  maxFileBytes: z
    .number()
    .int()
    .positive()
    .max(1024 * 1024)
    .default(DEFAULT_MAX_FILE_BYTES),
});

export const SearchMatchSchema = z.object({
  path: z.string(),
  line: z.number().int().positive(),
  text: z.string(),
});

export const SearchTextOutputSchema = z.object({
  query: z.string(),
  matches: z.array(SearchMatchSchema),
  truncated: z.boolean(),
  filesScanned: z.number().int().nonnegative(),
});

export const searchTextDeclaration: ToolDeclaration = {
  name: 'search_text',
  description:
    'Search for a literal substring in text files inside the active project. The query is matched verbatim (case-sensitive, no regex) — search for code identifiers, symbols, or exact strings (e.g. "numCtx", "qwen", "class Foo"), not natural-language phrases. Optionally narrow by filename with `glob`. Skips binaries and heavy directories.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 15_000,
  maxOutputBytes: 256_000,
};

function globToRegExp(glob: string): RegExp {
  // Escape regex metacharacters except * which we treat as wildcards.
  let pattern = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === '*' && glob[i + 1] === '*') {
      pattern += '.*';
      i += 1;
    } else if (ch === '*') {
      pattern += '[^/]*';
    } else if ('\\.[]{}()+-^$|?'.includes(ch)) {
      pattern += '\\' + ch;
    } else {
      pattern += ch;
    }
  }
  return new RegExp(`^${pattern}$`);
}

function matchesGlob(relPath: string, glob: string | undefined): boolean {
  if (glob === undefined) return true;
  const posix = relPath.split(path.sep).join('/');
  const re = globToRegExp(glob);
  // A slash-free pattern (e.g. "*.ts") matches the FILENAME at any depth — what
  // callers and models expect. Anchoring it to the full relative path made
  // "*.ts" match only top-level files and silently scan nothing in nested repos.
  // Use a pattern with a slash (e.g. "src/**", "packages/**/*.ts") to anchor to
  // a directory from the project root.
  if (!glob.includes('/')) {
    const base = posix.slice(posix.lastIndexOf('/') + 1);
    return re.test(base);
  }
  return re.test(posix);
}

async function searchFile(
  abs: string,
  query: string,
  maxFileBytes: number,
  remaining: { left: number },
  matches: z.infer<typeof SearchMatchSchema>[],
  projectRoot: string,
): Promise<boolean> {
  const handle = await open(abs, 'r');
  try {
    const { size } = await handle.stat();
    if (size === 0) return false;
    const toRead = Math.min(size, maxFileBytes);
    const buf = Buffer.alloc(toRead);
    const { bytesRead } = await handle.read(buf, 0, toRead, 0);
    const slice = buf.subarray(0, bytesRead);
    if (detectBinary(slice)) return false;

    const content = slice.toString('utf8');
    const lines = content.split(/\r?\n/);
    const rel = toProjectRelative(projectRoot, abs);
    for (let i = 0; i < lines.length; i++) {
      if (remaining.left <= 0) return true;
      const line = lines[i]!;
      if (line.includes(query)) {
        matches.push({
          path: rel,
          line: i + 1,
          text: line.length > 400 ? line.slice(0, 400) + '…' : line,
        });
        remaining.left -= 1;
      }
    }
    return false;
  } finally {
    await handle.close();
  }
}

async function walkSearch(
  projectRoot: string,
  dir: string,
  query: string,
  glob: string | undefined,
  maxFileBytes: number,
  state: {
    matches: z.infer<typeof SearchMatchSchema>[];
    truncated: boolean;
    filesScanned: number;
    remaining: { left: number };
    visited: Set<string>;
  },
  signal: AbortSignal,
): Promise<void> {
  if (state.truncated || signal.aborted || state.remaining.left <= 0) return;
  const names = await readdir(dir);
  for (const name of names) {
    if (state.truncated || signal.aborted || state.remaining.left <= 0) return;
    const abs = path.join(dir, name);
    let info;
    try {
      info = await lstat(abs);
    } catch {
      continue;
    }
    // Symlinks are never followed, matching list_files. This also makes
    // symlink cycles inside the project impossible to walk into.
    if (info.isSymbolicLink()) continue;

    if (info.isDirectory()) {
      if (shouldIgnoreDir(name)) continue;
      if (state.visited.has(abs)) continue;
      state.visited.add(abs);
      await walkSearch(projectRoot, abs, query, glob, maxFileBytes, state, signal);
      continue;
    }
    if (!info.isFile()) continue;

    const rel = toProjectRelative(projectRoot, abs);
    if (!matchesGlob(rel, glob)) continue;
    state.filesScanned += 1;
    const hitCap = await searchFile(
      abs,
      query,
      maxFileBytes,
      state.remaining,
      state.matches,
      projectRoot,
    );
    if (hitCap || state.remaining.left <= 0) {
      state.truncated = true;
      return;
    }
  }
}

export const searchTextTool: RegisteredTool<
  typeof SearchTextInputSchema,
  typeof SearchTextOutputSchema
> = {
  declaration: searchTextDeclaration,
  inputSchema: SearchTextInputSchema,
  outputSchema: SearchTextOutputSchema,
  async execute(input, ctx) {
    const start = await resolveContainedDirectory(ctx.project.rootPath, input.path);
    const state = {
      matches: [] as z.infer<typeof SearchMatchSchema>[],
      truncated: false,
      filesScanned: 0,
      remaining: { left: input.maxMatches },
      visited: new Set<string>([start]),
    };
    await walkSearch(
      ctx.project.rootPath,
      start,
      input.query,
      input.glob,
      input.maxFileBytes,
      state,
      ctx.signal,
    );
    if (ctx.signal.aborted) {
      throw new Error('cancelled');
    }
    return {
      query: input.query,
      matches: state.matches,
      truncated: state.truncated,
      filesScanned: state.filesScanned,
    };
  },
};
