import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { formatCommandPreview, spawnArgv } from '../dev/spawn-argv.js';
import type { RegisteredTool } from './types.js';

const SHELL_META = /[;&|`$<>(){}]|\n|\r/;

export function assertSafeGitRef(name: string, label: string): void {
  if (!name || name.length > 200) throw new Error(`${label} is invalid`);
  if (SHELL_META.test(name) || name.includes('..') || name.startsWith('-')) {
    throw new Error(`${label} contains forbidden characters`);
  }
}

export const GitStatusInputSchema = z.object({
  porcelain: z.boolean().default(true),
});

export const GitStatusOutputSchema = z.object({
  argv: z.array(z.string()),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().nullable(),
  redacted: z.boolean(),
  durationMs: z.number(),
});

export const gitStatusDeclaration: ToolDeclaration = {
  name: 'git_status',
  description: 'Show git status for the active project (read-only).',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 30_000,
  maxOutputBytes: 128_000,
};

export const gitStatusTool: RegisteredTool<
  typeof GitStatusInputSchema,
  typeof GitStatusOutputSchema
> = {
  declaration: gitStatusDeclaration,
  inputSchema: GitStatusInputSchema,
  outputSchema: GitStatusOutputSchema,
  async execute(input, ctx) {
    const argv = input.porcelain ? ['git', 'status', '--porcelain=v1', '-b'] : ['git', 'status'];
    const result = await spawnArgv({
      argv,
      cwd: ctx.project.rootPath,
      timeoutMs: 25_000,
      signal: ctx.signal,
    });
    return {
      argv: result.argv,
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      redacted: result.redacted,
      durationMs: result.durationMs,
    };
  },
};

export const GitDiffInputSchema = z.object({
  staged: z.boolean().default(false),
  path: z.string().min(1).max(500).optional(),
});

export const GitDiffOutputSchema = z.object({
  argv: z.array(z.string()),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().nullable(),
  hasChanges: z.boolean(),
  redacted: z.boolean(),
  durationMs: z.number(),
});

export const gitDiffDeclaration: ToolDeclaration = {
  name: 'git_diff',
  description:
    'Show git diff (unstaged by default, or --staged). Read-only evidence for the verifier.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 60_000,
  maxOutputBytes: 256_000,
};

export const gitDiffTool: RegisteredTool<typeof GitDiffInputSchema, typeof GitDiffOutputSchema> = {
  declaration: gitDiffDeclaration,
  inputSchema: GitDiffInputSchema,
  outputSchema: GitDiffOutputSchema,
  async execute(input, ctx) {
    const argv = ['git', 'diff'];
    if (input.staged) argv.push('--staged');
    if (input.path) {
      if (input.path.includes('..') || input.path.startsWith('/')) {
        throw new Error('path must be project-relative without ..');
      }
      argv.push('--', input.path);
    }
    const result = await spawnArgv({
      argv,
      cwd: ctx.project.rootPath,
      timeoutMs: 55_000,
      signal: ctx.signal,
    });
    return {
      argv: result.argv,
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      hasChanges: result.stdout.trim().length > 0,
      redacted: result.redacted,
      durationMs: result.durationMs,
    };
  },
};

export const GitLogInputSchema = z.object({
  limit: z.number().int().positive().max(50).default(10),
});

export const GitLogOutputSchema = z.object({
  argv: z.array(z.string()),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().nullable(),
  redacted: z.boolean(),
  durationMs: z.number(),
});

export const gitLogDeclaration: ToolDeclaration = {
  name: 'git_log',
  description: 'Show recent git commits (oneline). Read-only.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 30_000,
  maxOutputBytes: 64_000,
};

export const gitLogTool: RegisteredTool<typeof GitLogInputSchema, typeof GitLogOutputSchema> = {
  declaration: gitLogDeclaration,
  inputSchema: GitLogInputSchema,
  outputSchema: GitLogOutputSchema,
  async execute(input, ctx) {
    const argv = ['git', 'log', `--max-count=${String(input.limit)}`, '--oneline', '--decorate'];
    const result = await spawnArgv({
      argv,
      cwd: ctx.project.rootPath,
      timeoutMs: 25_000,
      signal: ctx.signal,
    });
    return {
      argv: result.argv,
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      redacted: result.redacted,
      durationMs: result.durationMs,
    };
  },
};

export { formatCommandPreview };
