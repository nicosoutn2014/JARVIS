import { z } from 'zod';

export const SessionWmEntryKindSchema = z.enum([
  'dig_in',
  'delegate_brief',
  'delegate_result',
  'note',
]);

export const SessionWmLaneEntrySchema = z.object({
  at: z.string().datetime(),
  kind: SessionWmEntryKindSchema,
  summary: z.string().min(1).max(400),
  body: z.string().max(12_000).default(''),
  jobId: z.string().optional(),
  agentId: z.string().max(40).optional(),
});

export const SessionWmLaneSchema = z.object({
  entries: z.array(SessionWmLaneEntrySchema).default([]),
});

export const SessionWorkingMemorySchema = z.object({
  sessionId: z.string().min(1),
  updatedAt: z.string().datetime(),
  jarvis: SessionWmLaneSchema,
  agents: z.record(z.string(), SessionWmLaneSchema).default({}),
});

export type SessionWmEntryKind = z.infer<typeof SessionWmEntryKindSchema>;
export type SessionWmLaneEntry = z.infer<typeof SessionWmLaneEntrySchema>;
export type SessionWmLane = z.infer<typeof SessionWmLaneSchema>;
export type SessionWorkingMemory = z.infer<typeof SessionWorkingMemorySchema>;
