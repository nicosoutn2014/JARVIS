import { z } from 'zod';

export const AutonomyEntryKindSchema = z.enum([
  'sentry.classify',
  'sentry.resolve.proposed',
  'sentry.resolve',
  'sentry.reopen',
  'spec.fix',
  'coding.review',
  'tech_lead.decision',
  'mail.triage.skip',
  'ops.brief',
]);

export const AutonomyEntryRefsSchema = z.object({
  sentryIssueId: z.string().optional(),
  sentryShortId: z.string().optional(),
  /** Human title of the Sentry issue / crash (for “FIX-045: resolves …”). */
  issueTitle: z.string().max(200).optional(),
  /** Spec id when known (e.g. FIX-045). */
  fixId: z.string().max(32).optional(),
  severity: z.enum(['P0', 'P1', 'P2', 'noise']).optional(),
  specPath: z.string().optional(),
  jobId: z.string().optional(),
  decision: z.enum(['approved', 'changes_requested']).optional(),
  mailUid: z.number().int().optional(),
});

export const AutonomyEntrySchema = z.object({
  id: z.string().uuid(),
  at: z.string().datetime(),
  kind: AutonomyEntryKindSchema,
  summary: z.string().min(1).max(800),
  refs: AutonomyEntryRefsSchema.default({}),
  briefedAt: z.string().datetime().optional(),
  dryRun: z.boolean().optional(),
});

export const AutonomyHudSchema = z.object({
  title: z.string().min(1).max(80).default('While you were away'),
  lines: z.array(z.string().min(1).max(240)).max(5),
  createdAt: z.string().datetime(),
});

export type AutonomyEntryKind = z.infer<typeof AutonomyEntryKindSchema>;
export type AutonomyEntryRefs = z.infer<typeof AutonomyEntryRefsSchema>;
export type AutonomyEntry = z.infer<typeof AutonomyEntrySchema>;
export type AutonomyHud = z.infer<typeof AutonomyHudSchema>;
