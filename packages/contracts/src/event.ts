import { z } from 'zod';
import { SessionSchema } from './session.js';
import { ProjectSchema } from './project.js';
import { ToolCallSchema, ToolResultSchema } from './tool.js';
import { PermissionRequestSchema, PermissionReceiptSchema } from './permission.js';
import { AuditEntrySchema } from './audit.js';
import { TaskPlanSchema, VerificationResultSchema } from './agent.js';
import { BrainIndexStatsSchema, BrainNodeSchema } from './brain.js';
import { VoiceStateSchema, VoiceTimingSchema, VoiceUtteranceSchema } from './voice.js';
import { TtsProviderIdSchema } from './tts.js';
import { MemoryRecordSchema } from './memory.js';
import { JarvisJobSchema } from './job.js';
import { StatsCardSchema, StatsSnapshotViewSchema } from './stats.js';
import { MailDraftSchema, MailPreviewSchema } from './mail.js';
import { AutonomyHudSchema } from './autonomy.js';
import { ResultPanelSchema } from './result-panel.js';

/**
 * Events streamed from the core to clients (desktop UI, later mobile).
 * Discriminated by `type` so clients can switch exhaustively.
 */
export const JarvisEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('session.started'), session: SessionSchema }),
  z.object({ type: z.literal('session.ended'), session: SessionSchema }),
  z.object({ type: z.literal('project.selected'), project: ProjectSchema }),
  z.object({
    type: z.literal('project.ready'),
    projectId: z.uuid(),
    displayName: z.string().min(1),
    playbook: z.object({
      briefPath: z.string().optional(),
      workflowCount: z.number().int().nonnegative(),
      cache: z.enum(['hit', 'built', 'none']),
    }),
  }),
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
  /**
   * Older tool rounds were folded to keep the transcript inside the window.
   * A first-class event rather than a `status` message: status is overwritten by
   * the next round within milliseconds, and this is the signal you need in order
   * to tell a long dig-in apart from a model losing the thread.
   */
  z.object({
    type: z.literal('context.compacted'),
    /** Rounds folded by this pass. */
    rounds: z.number().int().positive(),
    /** Rounds folded so far this turn. */
    totalRounds: z.number().int().positive(),
    /** Transcript size after folding, in characters. */
    contextChars: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal('brain.indexed'), stats: BrainIndexStatsSchema }),
  z.object({ type: z.literal('brain.invalidated'), reason: z.string().min(1) }),
  z.object({ type: z.literal('brain.node.read'), node: BrainNodeSchema }),
  z.object({
    type: z.literal('voice.state'),
    state: VoiceStateSchema,
    detail: z.string().optional(),
  }),
  z.object({
    type: z.literal('voice.wake'),
    keyword: z.string().min(1),
    confidence: z.number().min(0).max(1),
    latencyMs: z.number().nonnegative(),
  }),
  z.object({ type: z.literal('voice.transcript'), utterance: VoiceUtteranceSchema }),
  z.object({ type: z.literal('voice.timing'), timings: VoiceTimingSchema }),
  z.object({
    type: z.literal('voice.error'),
    code: z.string().min(1),
    message: z.string().min(1),
  }),
  z.object({
    type: z.literal('tts.started'),
    voice: z.string().min(1),
    provider: TtsProviderIdSchema,
    sampleRate: z.number().int().positive(),
    sentenceCount: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('tts.pcm'),
    seq: z.number().int().nonnegative(),
    sentenceIndex: z.number().int().nonnegative(),
    /** int16le PCM, base64 — never logged. */
    base64: z.string().min(1),
  }),
  z.object({
    type: z.literal('tts.completed'),
    latencyMs: z.number().nonnegative(),
    sentences: z.number().int().nonnegative(),
    redacted: z.boolean(),
  }),
  z.object({
    type: z.literal('tts.error'),
    code: z.string().min(1),
    message: z.string().min(1),
  }),
  /** Barge-in / explicit cancel — desktop must stop PCM playback immediately. */
  z.object({ type: z.literal('tts.cancel') }),
  z.object({ type: z.literal('memory.proposed'), memory: MemoryRecordSchema }),
  z.object({ type: z.literal('memory.saved'), memory: MemoryRecordSchema }),
  z.object({ type: z.literal('memory.updated'), memory: MemoryRecordSchema }),
  z.object({ type: z.literal('memory.forgotten'), id: z.uuid() }),
  z.object({
    type: z.literal('browser.closed'),
    sessionId: z.uuid(),
    urlsVisited: z.array(z.string()),
  }),
  z.object({
    type: z.literal('agent.delegated'),
    agentId: z.string().min(1),
    goal: z.string().min(1),
  }),
  z.object({
    type: z.literal('agent.completed'),
    agentId: z.string().min(1),
    ok: z.boolean(),
    summary: z.string().optional(),
  }),
  z.object({ type: z.literal('job.queued'), job: JarvisJobSchema }),
  z.object({ type: z.literal('job.started'), job: JarvisJobSchema }),
  z.object({ type: z.literal('job.completed'), job: JarvisJobSchema }),
  z.object({ type: z.literal('job.failed'), job: JarvisJobSchema }),
  z.object({
    type: z.literal('stats.collect.started'),
    projectId: z.uuid(),
  }),
  z.object({
    type: z.literal('stats.collected'),
    projectId: z.uuid(),
    collectedAt: z.string(),
    ok: z.boolean(),
    metricCount: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal('stats.card'), card: StatsCardSchema }),
  z.object({ type: z.literal('stats.hud.clear') }),
  z.object({
    type: z.literal('stats.hud.focus'),
    cardId: z.string().min(1).max(80),
  }),
  z.object({
    type: z.literal('stats.brief'),
    snapshot: StatsSnapshotViewSchema,
  }),
  z.object({ type: z.literal('mail.draft'), draft: MailDraftSchema }),
  z.object({ type: z.literal('mail.draft.clear') }),
  z.object({ type: z.literal('mail.preview'), preview: MailPreviewSchema }),
  z.object({ type: z.literal('mail.preview.clear') }),
  z.object({ type: z.literal('autonomy.hud'), hud: AutonomyHudSchema }),
  z.object({ type: z.literal('autonomy.hud.clear') }),
  z.object({ type: z.literal('result.panel'), panel: ResultPanelSchema }),
  z.object({ type: z.literal('result.panel.clear') }),
  z.object({
    type: z.literal('conversation.saved'),
    id: z.string().uuid(),
    title: z.string().min(1),
  }),
  z.object({
    type: z.literal('conversation.resumed'),
    id: z.string().uuid(),
    title: z.string().min(1),
    resultPanels: z.array(ResultPanelSchema).max(8).optional(),
  }),
]);

export type JarvisEvent = z.infer<typeof JarvisEventSchema>;
