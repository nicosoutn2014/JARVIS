import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import {
  isContained,
  resolveContainedDirectory,
  shouldIgnoreDir,
  toProjectRelative,
} from '@jarvis/project-sandbox';
import type { RegisteredTool } from './types.js';

export const ListFilesInputSchema = z.object({
  path: z.string().min(1).default('.'),
  // Tight defaults: deep listings dominate prompt tokens / latency (Prompt 4).
  maxDepth: z.number().int().min(0).max(20).default(2),
  maxEntries: z.number().int().min(1).max(5000).default(200),
});

export const ListFilesEntrySchema = z.object({
  path: z.string(),
  type: z.enum(['file', 'dir', 'symlink']),
  size: z.number().int().nonnegative().optional(),
});

export const ListFilesOutputSchema = z.object({
  root: z.string(),
  entries: z.array(ListFilesEntrySchema),
  truncated: z.boolean(),
  ignoredDirsSkipped: z.number().int().nonnegative(),
});

export const listFilesDeclaration: ToolDeclaration = {
  name: 'list_files',
  description:
    'List files and directories inside the active project. Heavy directories (node_modules, .git, build, …) are skipped by default.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: 64_000,
};

type ListEntry = z.infer<typeof ListFilesEntrySchema>;

interface WalkState {
  entries: ListEntry[];
  truncated: boolean;
  ignoredDirsSkipped: number;
}

async function walk(
  projectRoot: string,
  dir: string,
  depth: number,
  maxDepth: number,
  maxEntries: number,
  state: WalkState,
  signal: AbortSignal,
): Promise<void> {
  if (state.truncated || signal.aborted) return;
  const names = await readdir(dir);
  names.sort((a, b) => a.localeCompare(b));

  for (const name of names) {
    if (state.truncated || signal.aborted) return;
    const abs = path.join(dir, name);

    let linkInfo;
    try {
      linkInfo = await lstat(abs);
    } catch {
      continue;
    }

    if (linkInfo.isSymbolicLink()) {
      let target: string;
      try {
        target = await realpath(abs);
      } catch {
        continue;
      }
      if (!isContained(projectRoot, target)) continue;
      if (state.entries.length >= maxEntries) {
        state.truncated = true;
        return;
      }
      const entry: ListEntry = {
        path: toProjectRelative(projectRoot, abs),
        type: 'symlink',
      };
      state.entries.push(entry);
      continue;
    }

    if (linkInfo.isDirectory()) {
      if (shouldIgnoreDir(name)) {
        state.ignoredDirsSkipped += 1;
        continue;
      }
      if (state.entries.length >= maxEntries) {
        state.truncated = true;
        return;
      }
      state.entries.push({
        path: toProjectRelative(projectRoot, abs),
        type: 'dir',
      });
      if (depth < maxDepth) {
        await walk(projectRoot, abs, depth + 1, maxDepth, maxEntries, state, signal);
      }
      continue;
    }

    if (linkInfo.isFile()) {
      if (state.entries.length >= maxEntries) {
        state.truncated = true;
        return;
      }
      const fileStat = await stat(abs);
      state.entries.push({
        path: toProjectRelative(projectRoot, abs),
        type: 'file',
        size: fileStat.size,
      });
    }
  }
}

export const listFilesTool: RegisteredTool<
  typeof ListFilesInputSchema,
  typeof ListFilesOutputSchema
> = {
  declaration: listFilesDeclaration,
  inputSchema: ListFilesInputSchema,
  outputSchema: ListFilesOutputSchema,
  async execute(input, ctx) {
    const start = await resolveContainedDirectory(ctx.project.rootPath, input.path);
    const state: WalkState = { entries: [], truncated: false, ignoredDirsSkipped: 0 };
    await walk(ctx.project.rootPath, start, 0, input.maxDepth, input.maxEntries, state, ctx.signal);
    if (ctx.signal.aborted) {
      throw new Error('cancelled');
    }
    return {
      root: toProjectRelative(ctx.project.rootPath, start),
      entries: state.entries,
      truncated: state.truncated,
      ignoredDirsSkipped: state.ignoredDirsSkipped,
    };
  },
};
