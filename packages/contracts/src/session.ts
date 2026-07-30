import { z } from 'zod';

export const SessionStatusSchema = z.enum(['active', 'ended']);

/** One conversation/work session, always bound to a single active project. */
export const SessionSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().optional(),
  status: SessionStatusSchema,
});

export type Session = z.infer<typeof SessionSchema>;
export type SessionStatus = z.infer<typeof SessionStatusSchema>;
