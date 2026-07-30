import { z } from 'zod';

/**
 * A user-selected project directory. Jarvis may only operate inside `rootPath`.
 * `rootPath` must already be canonicalized (symlinks resolved) by the core
 * before a Project record is created — the schema enforces shape, the
 * project-sandbox package enforces containment.
 */
export const ProjectSchema = z.object({
  id: z.uuid(),
  displayName: z.string().min(1).max(200),
  /** Absolute, canonical path to the project root. */
  rootPath: z
    .string()
    .min(2)
    .refine((p) => p.startsWith('/'), { error: 'rootPath must be absolute' })
    .refine((p) => !p.includes('..'), { error: 'rootPath must not contain ..' }),
  selectedAt: z.iso.datetime(),
  /** Optional path to the Obsidian brain, relative to rootPath. */
  brainPath: z
    .string()
    .refine((p) => !p.startsWith('/') && !p.includes('..'), {
      error: 'brainPath must be relative to rootPath and must not contain ..',
    })
    .optional(),
});

export type Project = z.infer<typeof ProjectSchema>;
