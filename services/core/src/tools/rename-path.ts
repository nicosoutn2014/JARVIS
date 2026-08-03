import { access, constants, lstat, rename } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import {
  resolveContainedPath,
  resolveCreatableContainedPath,
  toProjectRelative,
  SandboxError,
} from '@jarvis/project-sandbox';
import type { RegisteredTool } from './types.js';

export const RenamePathInputSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});

export const RenamePathOutputSchema = z.object({
  from: z.string(),
  to: z.string(),
  kind: z.enum(['file', 'directory']),
  applied: z.boolean(),
});

export const renamePathDeclaration: ToolDeclaration = {
  name: 'rename_path',
  description:
    'Rename or move a file/directory inside the project (atomic fs rename). Use this for folder renames — do not use run_command/mv (not allowlisted). Requires user approval.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 15_000,
  maxOutputBytes: 8_000,
};

function assertProjectRelative(rel: string, field: string): void {
  if (rel.includes('..') || path.isAbsolute(rel) || rel.startsWith('/') || rel.includes('\0')) {
    throw new SandboxError('escape', `${field} must be project-relative without ..`);
  }
}

export function previewRenamePath(input: { from: string; to: string }): string {
  return `rename\n  from: ${input.from}\n  to:   ${input.to}`;
}

export const renamePathTool: RegisteredTool<
  typeof RenamePathInputSchema,
  typeof RenamePathOutputSchema
> = {
  declaration: renamePathDeclaration,
  inputSchema: RenamePathInputSchema,
  outputSchema: RenamePathOutputSchema,
  async execute(input, ctx) {
    assertProjectRelative(input.from, 'from');
    assertProjectRelative(input.to, 'to');
    if (input.from.replace(/\/$/, '') === input.to.replace(/\/$/, '')) {
      throw new Error('from and to are the same path');
    }

    const fromAbs = await resolveContainedPath(ctx.project.rootPath, input.from);
    const info = await lstat(fromAbs);
    const kind = info.isDirectory() ? 'directory' : info.isFile() ? 'file' : null;
    if (kind === null) {
      throw new Error('Source is neither a file nor a directory');
    }

    const toAbs = await resolveCreatableContainedPath(ctx.project.rootPath, input.to);
    // Destination must not already exist (no overwrite).
    try {
      await access(toAbs, constants.F_OK);
      throw new Error(`Destination already exists: ${input.to}`);
    } catch (err: unknown) {
      if (err instanceof Error && err.message.startsWith('Destination already exists')) throw err;
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') throw err;
    }

    // Parent of destination must already exist.
    const parent = path.dirname(toAbs);
    try {
      await access(parent, constants.F_OK);
    } catch {
      throw new Error(`Destination parent does not exist: ${path.dirname(input.to)}`);
    }

    await rename(fromAbs, toAbs);

    return {
      from: toProjectRelative(ctx.project.rootPath, fromAbs),
      to: toProjectRelative(ctx.project.rootPath, toAbs),
      kind,
      applied: true,
    };
  },
};
