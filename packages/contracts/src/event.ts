import { z } from 'zod';
import { SessionSchema } from './session.js';
import { ProjectSchema } from './project.js';
import { ToolCallSchema, ToolResultSchema } from './tool.js';
import { PermissionRequestSchema, PermissionReceiptSchema } from './permission.js';
import { AuditEntrySchema } from './audit.js';
import { TaskPlanSchema, VerificationResultSchema } from './agent.js';
import { BrainIndexStatsSchema, BrainNodeSchema } from './brain.js';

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
  z.object({ type: z.literal('plan.created'), plan: TaskPlanSchema }),
  z.object({
    type: z.literal('plan.step.started'),
    stepId: z.string().min(1),
    title: z.string().min(1),
  }),
  z.object({
    type: z.literal('plan.step.completed'),
    stepId: z.string().min(1),
    title: z.string().min(1),
    ok: z.boolean(),
  }),
  z.object({ type: z.literal('verification.completed'), result: VerificationResultSchema }),
  z.object({ type: z.literal('brain.indexed'), stats: BrainIndexStatsSchema }),
  z.object({ type: z.literal('brain.invalidated'), reason: z.string().min(1) }),
  z.object({ type: z.literal('brain.node.read'), node: BrainNodeSchema }),
]);

export type JarvisEvent = z.infer<typeof JarvisEventSchema>;
