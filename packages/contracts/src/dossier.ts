import { z } from 'zod';

export const DossierFactSchema = z.object({
  key: z.string().min(1).max(120),
  value: z.union([z.string(), z.number(), z.boolean()]),
  label: z.string().max(200).optional(),
  window: z.string().max(40).optional(),
});

export const DossierFreshnessSchema = z.enum(['fresh', 'aging', 'stale']);

export const DossierRecordSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1).max(40),
  jobId: z.string().optional(),
  goal: z.string().min(1).max(2_000),
  at: z.string().min(1),
  summary: z.string().min(1).max(4_000),
  artifacts: z.array(z.string()).default([]),
  sources: z.array(z.string()).default([]),
  facts: z.array(DossierFactSchema).default([]),
  data: z.record(z.string(), z.unknown()).optional(),
  /** Suggested freshness window in ms (agent-specific default applied at write). */
  ttlHintMs: z.number().int().positive(),
});

export const DossierEntryViewSchema = DossierRecordSchema.extend({
  ageMs: z.number().int().nonnegative(),
  freshness: DossierFreshnessSchema,
});

export const DossierFileSchema = z.object({
  projectKey: z.string().min(1),
  updatedAt: z.string().min(1),
  entries: z.array(DossierRecordSchema).default([]),
});

export type DossierFact = z.infer<typeof DossierFactSchema>;
export type DossierFreshness = z.infer<typeof DossierFreshnessSchema>;
export type DossierRecord = z.infer<typeof DossierRecordSchema>;
export type DossierEntryView = z.infer<typeof DossierEntryViewSchema>;
export type DossierFile = z.infer<typeof DossierFileSchema>;
