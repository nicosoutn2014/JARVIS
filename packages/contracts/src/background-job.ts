import { z } from 'zod';

export const BackgroundJobStatusSchema = z.enum(['idle', 'running', 'error']);

/** Long-running / scheduled work (stats collectors, etc.) — not specialist delegate jobs. */
export const BackgroundJobSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(80),
  status: BackgroundJobStatusSchema,
  lastRunAt: z.string().nullable(),
  lastOk: z.boolean().nullable(),
  nextRunAt: z.string().nullable(),
  intervalMs: z.number().int().positive().optional(),
  detail: z.string().max(240).optional(),
  /** Short lines for click popover (e.g. FIX-045: resolves …). */
  highlights: z.array(z.string().min(1).max(240)).max(5).optional(),
});

export type BackgroundJobStatus = z.infer<typeof BackgroundJobStatusSchema>;
export type BackgroundJob = z.infer<typeof BackgroundJobSchema>;
