import path from 'node:path';
import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { resolveContainedFile } from '@jarvis/project-sandbox';
import { formatCommandPreview, spawnArgv } from '../dev/spawn-argv.js';
import { assertSafeGitRef } from './git-read.js';
import type { RegisteredTool } from './types.js';

export const CreateBranchInputSchema = z.object({
  name: z.string().min(1).max(200),
  checkout: z.boolean().default(true),
});

export const CreateBranchOutputSchema = z.object({
  argv: z.array(z.string()),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().nullable(),
  branch: z.string(),
  durationMs: z.number(),
});

export const createBranchDeclaration: ToolDeclaration = {
  name: 'create_branch',
  description:
    'Create a local git branch (optionally check it out). Never pushes. Requires approval.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 30_000,
  maxOutputBytes: 32_000,
};

export function previewCreateBranch(input: unknown, cwd: string): string | undefined {
  const parsed = CreateBranchInputSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const argv = parsed.data.checkout
    ? ['git', 'switch', '-c', parsed.data.name]
    : ['git', 'branch', parsed.data.name];
  return formatCommandPreview(argv, cwd);
}

export const createBranchTool: RegisteredTool<
  typeof CreateBranchInputSchema,
  typeof CreateBranchOutputSchema
> = {
  declaration: createBranchDeclaration,
  inputSchema: CreateBranchInputSchema,
  outputSchema: CreateBranchOutputSchema,
  async execute(input, ctx) {
    assertSafeGitRef(input.name, 'branch name');
    const argv = input.checkout
      ? ['git', 'switch', '-c', input.name]
      : ['git', 'branch', input.name];
    const result = await spawnArgv({
      argv,
      cwd: ctx.project.rootPath,
      timeoutMs: 25_000,
      signal: ctx.signal,
    });
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.trim() || result.stdout.trim() || 'create_branch failed');
    }
    return {
      argv: result.argv,
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      branch: input.name,
      durationMs: result.durationMs,
    };
  },
};

export const StageFilesInputSchema = z.object({
  paths: z.array(z.string().min(1).max(500)).min(1).max(100),
});

export const StageFilesOutputSchema = z.object({
  argv: z.array(z.string()),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().nullable(),
  staged: z.array(z.string()),
  durationMs: z.number(),
});

export const stageFilesDeclaration: ToolDeclaration = {
  name: 'stage_files',
  description: 'Stage project-relative paths with git add. Requires approval. No push.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 30_000,
  maxOutputBytes: 32_000,
};

/**
 * Show the files that will actually be staged, not just the command.
 *
 * `git add -- .` (or any directory or glob) is opaque: the user sees the path
 * they were asked about and cannot tell that it sweeps in untracked files they
 * never intended — which a level-2 `create_commit` would then commit. Same rule
 * as `run_command` for interpreters: if the preview cannot show what the action
 * does, the approval is not informed. `--dry-run` asks git itself.
 */
export async function previewStageFiles(input: unknown, cwd: string): Promise<string | undefined> {
  const parsed = StageFilesInputSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const header = formatCommandPreview(['git', 'add', '--', ...parsed.data.paths], cwd);

  try {
    const dry = await spawnArgv({
      argv: ['git', 'add', '--dry-run', '--', ...parsed.data.paths],
      cwd,
      timeoutMs: 10_000,
      signal: AbortSignal.timeout(10_000),
    });
    const lines = dry.stdout.trim();
    if (dry.exitCode !== 0) {
      return `${header}\n\n[git could not resolve these paths]\n${dry.stderr.trim().slice(0, 500)}`;
    }
    if (lines === '') return `${header}\n\nNothing to stage — no changes match these paths.`;
    const listed = lines.split('\n');
    const shown = listed.slice(0, 50).join('\n');
    const more = listed.length > 50 ? `\n…and ${String(listed.length - 50)} more` : '';
    return `${header}\n\nWill stage ${String(listed.length)} path(s):\n${shown}${more}`;
  } catch {
    return `${header}\n\n[could not preview which files this stages]`;
  }
}

export const stageFilesTool: RegisteredTool<
  typeof StageFilesInputSchema,
  typeof StageFilesOutputSchema
> = {
  declaration: stageFilesDeclaration,
  inputSchema: StageFilesInputSchema,
  outputSchema: StageFilesOutputSchema,
  async execute(input, ctx) {
    for (const p of input.paths) {
      if (p.includes('..') || p.startsWith('/')) {
        throw new Error(`Invalid path: ${p}`);
      }
      // Allow staging new files that do not exist yet? git add needs the path —
      // resolve parent containment via resolveContainedFile when file exists;
      // for new files, still reject escapes.
      try {
        await resolveContainedFile(ctx.project.rootPath, p);
      } catch {
        const abs = path.resolve(ctx.project.rootPath, p);
        if (!abs.startsWith(ctx.project.rootPath + path.sep) && abs !== ctx.project.rootPath) {
          throw new Error(`Path escapes project: ${p}`);
        }
      }
    }
    const argv = ['git', 'add', '--', ...input.paths];
    const result = await spawnArgv({
      argv,
      cwd: ctx.project.rootPath,
      timeoutMs: 25_000,
      signal: ctx.signal,
    });
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.trim() || 'stage_files failed');
    }
    return {
      argv: result.argv,
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      staged: input.paths,
      durationMs: result.durationMs,
    };
  },
};

export const CreateCommitInputSchema = z.object({
  message: z.string().min(1).max(2_000),
});

export const CreateCommitOutputSchema = z.object({
  argv: z.array(z.string()),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().nullable(),
  message: z.string(),
  durationMs: z.number(),
});

export const createCommitDeclaration: ToolDeclaration = {
  name: 'create_commit',
  description: 'Create a local git commit with the given message. Never pushes. Requires approval.',
  requiredLevel: 2,
  reversible: false,
  timeoutMs: 60_000,
  maxOutputBytes: 64_000,
};

export function previewCreateCommit(input: unknown, cwd: string): string | undefined {
  const parsed = CreateCommitInputSchema.safeParse(input);
  if (!parsed.success) return undefined;
  return `${formatCommandPreview(['git', 'commit', '-m', parsed.data.message], cwd)}\n\nmessage:\n${parsed.data.message}`;
}

export const createCommitTool: RegisteredTool<
  typeof CreateCommitInputSchema,
  typeof CreateCommitOutputSchema
> = {
  declaration: createCommitDeclaration,
  inputSchema: CreateCommitInputSchema,
  outputSchema: CreateCommitOutputSchema,
  async execute(input, ctx) {
    if (/[;&|`$<>]/.test(input.message)) {
      throw new Error('Commit message contains forbidden characters');
    }
    const argv = ['git', 'commit', '-m', input.message];
    const result = await spawnArgv({
      argv,
      cwd: ctx.project.rootPath,
      timeoutMs: 55_000,
      signal: ctx.signal,
      env: {
        // Avoid hanging on editor / gpg prompts in headless runs.
        GIT_EDITOR: 'true',
        GIT_TERMINAL_PROMPT: '0',
      },
    });
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.trim() || result.stdout.trim() || 'create_commit failed');
    }
    return {
      argv: result.argv,
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      message: input.message,
      durationMs: result.durationMs,
    };
  },
};
