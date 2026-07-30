import { z } from 'zod';
import { SessionSchema } from './session.js';
import { ProjectSchema } from './project.js';
import { ToolCallSchema, ToolResultSchema } from './tool.js';
import { PermissionRequestSchema, PermissionReceiptSchema } from './permission.js';
import { AuditEntrySchema } from './audit.js';

/**
 * Events streamed from the core to clients (desktop UI, later mobile).
 * Discriminated by `type` so clients can switch exhaustively.
 */
export const JarvisEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('session.started'), session: SessionSchema }),
  z.object({ type: z.literal('session.ended'), session: SessionSchema }),
  z.object({ type: z.literal('project.selected'), project: ProjectSchema }),
  z.object({ type: z.literal('tool.called'), call: ToolCallSchema }),
  z.object({ type: z.literal('tool.completed'), result: ToolResultSchema }),
  z.object({ type: z.literal('permission.requested'), request: PermissionRequestSchema }),
  z.object({ type: z.literal('permission.resolved'), request: PermissionRequestSchema }),
  z.object({ type: z.literal('permission.receipt'), receipt: PermissionReceiptSchema }),
  z.object({ type: z.literal('audit.logged'), entry: AuditEntrySchema }),
]);

export type JarvisEvent = z.infer<typeof JarvisEventSchema>;
