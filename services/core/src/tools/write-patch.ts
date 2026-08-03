import { lstat, mkdir, open, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import {
  resolveContainedFile,
  resolveCreatableContainedPath,
  toProjectRelative,
  SandboxError,
} from '@jarvis/project-sandbox';
import type { CoreStore } from '../store.js';
import { detectBinary } from './read-file.js';
import type { RegisteredTool, ToolContext } from './types.js';

export const WritePatchInputSchema = z
  .object({
    path: z.string().min(1),
    oldText: z.string().optional(),
    newText: z.string().optional(),
    create: z.boolean().default(false),
    content: z.string().optional(),
    /** When true, return a preview without writing. */
    dryRun: z.boolean().default(false),
  })
  .superRefine((val, ctx) => {
    if (val.create) {
      if (val.content === undefined) {
        ctx.addIssue({ code: 'custom', message: 'create requires content', path: ['content'] });
      }
    } else if (val.oldText === undefined || val.newText === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'patch requires oldText and newText',
        path: ['oldText'],
      });
    }
  });

export const WritePatchOutputSchema = z.object({
  path: z.string(),
  applied: z.boolean(),
  dryRun: z.boolean(),
  preview: z.string(),
  bytesWritten: z.number().int().nonnegative().optional(),
});

export const writePatchDeclaration: ToolDeclaration = {
  name: 'write_patch',
  description:
    'Apply a precise text patch (oldText→newText) or create a new file. Prefer patches over whole-file rewrites. Requires user approval.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 15_000,
  maxOutputBytes: 512_000,
};

function makeUnifiedPreview(rel: string, before: string, after: string): string {
  const beforeLines = before.split('\n');
  const afterLines = after.split('\n');
  const lines = [`--- a/${rel}`, `+++ b/${rel}`];
  // Simple full-file hunk for clarity (exact replace tool).
  lines.push(`@@ -1,${beforeLines.length} +1,${afterLines.length} @@`);
  for (const l of beforeLines) lines.push(`-${l}`);
  for (const l of afterLines) lines.push(`+${l}`);
  const text = lines.join('\n');
  return text.length > 20_000 ? text.slice(0, 20_000) + '\n…[truncated]' : text;
}

async function readTextFile(abs: string): Promise<string> {
  const handle = await open(abs, 'r');
  try {
    const { size } = await handle.stat();
    if (size > 1024 * 1024) throw new Error('File too large to patch (>1MiB)');
    const buf = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buf, 0, size, 0);
    const slice = buf.subarray(0, bytesRead);
    if (detectBinary(slice)) throw new Error('binary_file');
    return slice.toString('utf8');
  } finally {
    await handle.close();
  }
}

export const writePatchTool: RegisteredTool<
  typeof WritePatchInputSchema,
  typeof WritePatchOutputSchema
> = {
  declaration: writePatchDeclaration,
  inputSchema: WritePatchInputSchema,
  outputSchema: WritePatchOutputSchema,
  async execute(input, ctx) {
    const root = ctx.project.rootPath;

    if (input.create) {
      // Ensure parent is inside root; file must not exist (or we treat as create-only).
      const joined = path.resolve(root, input.path);
      if (!joined.startsWith(root + path.sep) && joined !== root) {
        throw new SandboxError('escape', 'Path escapes the project root');
      }
      // lstat, not realpath: a symlink at this path must be refused rather
      // than resolved. Resolving would either escape the root or (when the
      // target is outside) look like "nothing is here" and let the write below
      // follow the link and clobber a file outside the project.
      let existing: Awaited<ReturnType<typeof lstat>> | undefined;
      try {
        existing = await lstat(joined);
      } catch {
        existing = undefined;
      }
      if (existing?.isSymbolicLink()) {
        throw new SandboxError('escape', 'Refusing to write through a symlink');
      }
      if (existing) throw new Error('File already exists; use a patch instead of create');

      const content = input.content ?? '';
      const preview = makeUnifiedPreview(input.path, '', content);
      if (input.dryRun) {
        return { path: input.path, applied: false, dryRun: true, preview };
      }

      // Parents may not exist yet (e.g. new specs/features/FEAT-…/). Validate
      // lexical containment, then create the tree — do not require the parent
      // to already exist (resolveContainedPath would throw not_found).
      const parent = path.dirname(joined);
      if (parent !== root) {
        await resolveCreatableContainedPath(root, path.relative(root, parent) || '.');
      }
      await mkdir(parent, { recursive: true });
      // 'wx' fails if anything exists at the path, including a symlink planted
      // between the check above and this write.
      await writeFile(joined, content, { encoding: 'utf8', flag: 'wx' });
      // Verify final realpath is still contained.
      const real = await resolveContainedFile(root, input.path);
      return {
        path: toProjectRelative(root, real),
        applied: true,
        dryRun: false,
        preview,
        bytesWritten: Buffer.byteLength(content, 'utf8'),
      };
    }

    const abs = await resolveContainedFile(root, input.path);
    const before = await readTextFile(abs);
    const oldText = input.oldText ?? '';
    const newText = input.newText ?? '';
    if (!before.includes(oldText)) {
      throw new Error('oldText not found in file (file may have changed)');
    }
    if (oldText === '') {
      throw new Error('oldText must not be empty for patches');
    }
    const occurrences = before.split(oldText).length - 1;
    if (occurrences !== 1) {
      throw new Error(`oldText matches ${occurrences} times; must be unique`);
    }
    const after = before.replace(oldText, newText);
    const rel = toProjectRelative(root, abs);
    const preview = makeUnifiedPreview(rel, before, after);

    if (input.dryRun) {
      return { path: rel, applied: false, dryRun: true, preview };
    }

    // TOCTOU: re-resolve before write.
    const abs2 = await resolveContainedFile(root, input.path);
    const before2 = await readTextFile(abs2);
    if (before2 !== before) {
      throw new Error('File changed after approval; refusing to write');
    }
    await writeFile(abs2, after, 'utf8');
    return {
      path: toProjectRelative(root, abs2),
      applied: true,
      dryRun: false,
      preview,
      bytesWritten: Buffer.byteLength(after, 'utf8'),
    };
  },
};

/** Build a dry-run preview without going through the tool runner (for permission UI). */
export async function previewWritePatch(
  rootPath: string,
  input: z.infer<typeof WritePatchInputSchema>,
): Promise<string> {
  const parsed = WritePatchInputSchema.parse({ ...input, dryRun: true });
  const fakeCtx: ToolContext = {
    project: {
      id: '00000000-0000-4000-8000-000000000000',
      displayName: 'preview',
      rootPath,
      selectedAt: new Date().toISOString(),
    },
    sessionId: '00000000-0000-4000-8000-000000000000',
    store: null as unknown as CoreStore,
    signal: new AbortController().signal,
  };
  const out = await writePatchTool.execute(parsed, fakeCtx);
  return out.preview;
}
