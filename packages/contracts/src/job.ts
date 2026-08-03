import { z } from 'zod';

export const JobStatusSchema = z.enum(['queued', 'running', 'done', 'failed', 'cancelled']);

export const JobLogKindSchema = z.enum(['status', 'tool', 'step', 'warn', 'error']);

export const JobLogEntrySchema = z.object({
  at: z.iso.datetime(),
  kind: JobLogKindSchema,
  message: z.string().min(1),
});

export const JarvisJobSchema = z.object({
  id: z.uuid(),
  agentId: z.string().min(1),
  goal: z.string().min(1),
  projectId: z.uuid(),
  status: JobStatusSchema,
  summary: z.string().optional(),
  /** Spoken/chat notice prepared when the job finishes (for mic-off playback). */
  notice: z.string().optional(),
  ok: z.boolean().optional(),
  /** Bounded activity trail for the desktop roster flyout. */
  log: z.array(JobLogEntrySchema).default([]),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type JobStatus = z.infer<typeof JobStatusSchema>;
export type JobLogKind = z.infer<typeof JobLogKindSchema>;
export type JobLogEntry = z.infer<typeof JobLogEntrySchema>;
export type JarvisJob = z.infer<typeof JarvisJobSchema>;
