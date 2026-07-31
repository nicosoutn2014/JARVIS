import { z } from 'zod';

/**
 * Persistent memory types (plan §8). `working` is the in-session chat history
 * in CoreStore — it is not stored in the memory SQLite database.
 */
export const MemoryKindSchema = z.enum(['working', 'episodic', 'project', 'global']);

export const MemorySensitivitySchema = z.enum(['normal', 'sensitive', 'high_impact']);

export const MemoryStatusSchema = z.enum([
  'pending',
  'active',
  'pinned',
  'archived',
  'forgotten',
]);

export const MemoryRecordSchema = z.object({
  id: z.uuid(),
  /** Persistent kinds only in SQLite; `working` is virtual (session history). */
  kind: z.enum(['episodic', 'project', 'global']),
  content: z.string().min(1).max(8_000),
  /** Provenance the UI/agent can show — never invent this. */
  source: z.string().min(1).max(2_000),
  /**
   * Isolation key: project index key, `global`, or `session:<uuid>` for episodic.
   * Never accept a model-supplied absolute path here.
   */
  scope: z.string().min(1).max(200),
  confidence: z.number().min(0).max(1),
  sensitivity: MemorySensitivitySchema,
  status: MemoryStatusSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().optional(),
  sessionId: z.uuid().optional(),
  projectId: z.uuid().optional(),
});

export const MemoryProposeInputSchema = z.object({
  content: z.string().min(1).max(8_000),
  kind: z.enum(['episodic', 'project', 'global']).default('project'),
  source: z.string().min(1).max(2_000),
  confidence: z.number().min(0).max(1).default(0.7),
  sensitivity: MemorySensitivitySchema.default('normal'),
  expiresAt: z.iso.datetime().optional(),
});

export type MemoryKind = z.infer<typeof MemoryKindSchema>;
export type MemorySensitivity = z.infer<typeof MemorySensitivitySchema>;
export type MemoryStatus = z.infer<typeof MemoryStatusSchema>;
export type MemoryRecord = z.infer<typeof MemoryRecordSchema>;
export type MemoryProposeInput = z.infer<typeof MemoryProposeInputSchema>;
