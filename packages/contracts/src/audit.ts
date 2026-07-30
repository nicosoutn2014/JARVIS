import { z } from 'zod';

export const AuditActorSchema = z.enum(['user', 'jarvis', 'agent', 'system']);

export const AuditCategorySchema = z.enum([
  'session',
  'project',
  'tool',
  'permission',
  'model',
  'memory',
  'security',
]);

/**
 * Append-only audit entry. Every side-effectful operation in the core must
 * emit one. `data` must already be redacted before it reaches this record.
 */
export const AuditEntrySchema = z.object({
  id: z.uuid(),
  sessionId: z.uuid().optional(),
  timestamp: z.iso.datetime(),
  actor: AuditActorSchema,
  category: AuditCategorySchema,
  summary: z.string().min(1).max(1000),
  data: z.unknown().optional(),
  /** True when secret redaction modified `data` or `summary`. */
  redacted: z.boolean().default(false),
});

export type AuditActor = z.infer<typeof AuditActorSchema>;
export type AuditCategory = z.infer<typeof AuditCategorySchema>;
export type AuditEntry = z.infer<typeof AuditEntrySchema>;
