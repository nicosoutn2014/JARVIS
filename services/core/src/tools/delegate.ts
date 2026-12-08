import { z } from 'zod';
import { TaskPlanSchema, type ToolDeclaration } from '@jarvis/contracts';
import {
  getAgentDefinition,
  listDelegatableAgents,
} from '../harness/registry.js';
import { isLobbyProject } from '../project/lobby.js';
import {
  mergeDelegateContext,
  mergeSpecReserveContext,
  NON_SDD_SPEC_BRIEF,
  reserveSpecFeatureFolder,
  resolveSpecPathBrief,
} from '../project/spec-folder.js';
import {
  shouldForwardAttachments,
  wrapAttachmentBrief,
} from '../chat/attachment-brief.js';
import type { CoreStore } from '../store.js';
import {
  appendAgentEntry,
  appendJarvisEntry,
  buildDelegateBriefEntry,
  buildDelegateResultEntry,
} from '../session-wm/memory.js';
import type { RegisteredTool } from './types.js';

function recordDelegateBrief(
  store: CoreStore,
  options: { agentId: string; goal: string; context?: string; jobId?: string },
): void {
  const { agent, jarvisNote } = buildDelegateBriefEntry(options);
  store.updateSessionWorkingMemory((wm) => {
    let next = appendAgentEntry(wm, options.agentId, agent);
    next = appendJarvisEntry(next, jarvisNote);
    return next;
  });
}

function recordDelegateResult(
  store: CoreStore,
  options: {
    agentId: string;
    goal: string;
    summary: string;
    body?: string;
    jobId?: string;
  },
): void {
  const { agent, jarvisMirror } = buildDelegateResultEntry(options);
  store.updateSessionWorkingMemory((wm) => {
    let next = appendAgentEntry(wm, options.agentId, agent);
    next = appendJarvisEntry(next, jarvisMirror);
    return next;
  });
}

/** Agents that touch existing specs — inject resolved FEAT folder paths. */
const SPEC_PATH_INJECT_AGENTS = new Set([
  'coding',
  'documentation',
  'architecture',
  'discovery',
]);

// Dynamic import of runAgentExecutor — static would cycle:
// tools/registry → delegate → executor → tools/registry.

export const DelegateInputSchema = z.object({
  agentId: z.string().min(1),
  goal: z.string().min(1).max(4_000),
  context: z.string().max(4_000).optional(),
  /**
   * Forward this chat's attached PDF/image extract into the specialist brief.
   * Omit to auto-detect from the goal. Never sent to `web`.
   */
  includeAttachments: z.boolean().optional(),
  /** async (default): background job + immediate return. sync: wait for result. */
  mode: z.enum(['sync', 'async']).default('async'),
});

export const DelegateOutputSchema = z.object({
  agentId: z.string(),
  summary: z.string(),
  evidence: z.array(z.string()),
  rawExcerpt: z.string(),
  ok: z.boolean(),
  mode: z.enum(['sync', 'async']),
  jobId: z.string().uuid().optional(),
});

export const delegateDeclaration: ToolDeclaration = {
  name: 'delegate',
  description:
    'Hand a domain task to a specialist (coding/developer, architecture, discovery, stats, documentation, spec, web). ' +
    'For FEAT/FIX review, implement, rename, or edit: put the exact specs/features/{ID}-slug/ path in goal and context ' +
    '(resolve via list_files first — never invent or truncate the slug). The core also injects resolved paths when ids are detectable. ' +
    'Up to 3 different specialists may run in parallel per project; the same agent cannot run twice at once. ' +
    'Use web for public internet research (browser; never leak project secrets). ' +
    'Default mode is async: queues a background job and returns immediately with jobId — reply to the user with a short ACK only; the core will notify when the job finishes. ' +
    'When the specialist needs an attached PDF/image as evidence, set includeAttachments=true (or mention the file in the goal). The core injects the extract. Never for web. ' +
    'Use mode=sync only for debugging. Do not narrate specialist retries.',
  requiredLevel: 0,
  reversible: true,
  // Nested specialist budgets can reach ~240s; keep headroom for sync mode.
  timeoutMs: 300_000,
  maxOutputBytes: 48_000,
};

function resolveAgentId(raw: string): string {
  if (raw === 'developer') return 'coding';
  return raw;
}

function excerpt(text: string, max = 800): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1)}…`;
}

export const delegateTool: RegisteredTool<
  typeof DelegateInputSchema,
  typeof DelegateOutputSchema
> = {
  declaration: delegateDeclaration,
  inputSchema: DelegateInputSchema,
  outputSchema: DelegateOutputSchema,
  async execute(input, ctx) {
    if (!ctx.harness) {
      throw new Error('delegate_unavailable: harness runtime not configured');
    }
    if (isLobbyProject(ctx.project)) {
      throw new Error('mount_project_first: select a project before delegating');
    }

    const agentId = resolveAgentId(input.agentId.trim());
    if (agentId === 'jarvis') {
      throw new Error('cannot_delegate_to_jarvis');
    }

    let agent;
    try {
      agent = getAgentDefinition(agentId);
    } catch {
      const known = listDelegatableAgents()
        .map((a) => a.id)
        .concat(['developer'])
        .join(', ');
      throw new Error(`unknown_agent: ${input.agentId}. Known: ${known}`);
    }

    const mode = input.mode;

    let context = input.context;
    let reservedFolder: string | undefined;
    let resolvedPaths: string[] = [];
    if (agentId === 'spec') {
      try {
        const reserved = await reserveSpecFeatureFolder({
          rootPath: ctx.project.rootPath,
          goal: input.goal,
          ...(input.context !== undefined ? { context: input.context } : {}),
        });
        if (reserved) {
          context = mergeSpecReserveContext(input.context, reserved);
          reservedFolder = reserved.folderRel;
          ctx.store.appendAudit({
            sessionId: ctx.sessionId,
            actor: 'jarvis',
            category: 'tool',
            summary: `Reserved spec folder ${reserved.folderRel}`,
            data: {
              id: reserved.id,
              folderRel: reserved.folderRel,
              created: reserved.created,
            },
          });
        } else {
          context = mergeDelegateContext(input.context, NON_SDD_SPEC_BRIEF);
          ctx.store.appendAudit({
            sessionId: ctx.sessionId,
            actor: 'jarvis',
            category: 'tool',
            summary: 'Spec folder reserve skipped: project is not SDD',
          });
        }
      } catch (err: unknown) {
        // Non-fatal: Spec can still try write_patch (parents mkdir fixed).
        const message = err instanceof Error ? err.message : 'spec_reserve_failed';
        ctx.store.appendAudit({
          sessionId: ctx.sessionId,
          actor: 'jarvis',
          category: 'tool',
          summary: `Spec folder reserve skipped: ${message}`,
        });
      }
    } else if (SPEC_PATH_INJECT_AGENTS.has(agentId)) {
      try {
        const resolved = await resolveSpecPathBrief({
          rootPath: ctx.project.rootPath,
          goal: input.goal,
          ...(input.context !== undefined ? { context: input.context } : {}),
        });
        if (resolved) {
          context = mergeDelegateContext(context, resolved.brief);
          resolvedPaths = resolved.folders.map((f) => f.folderRel);
          if (resolved.rename) {
            resolvedPaths.push(`rename:${resolved.rename.fromRel}→${resolved.rename.toRel}`);
          }
          ctx.store.appendAudit({
            sessionId: ctx.sessionId,
            actor: 'jarvis',
            category: 'tool',
            summary: `Injected resolved spec paths for ${agentId}`,
            data: {
              folders: resolved.folders,
              ...(resolved.rename !== undefined ? { rename: resolved.rename } : {}),
            },
          });
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'spec_path_resolve_failed';
        ctx.store.appendAudit({
          sessionId: ctx.sessionId,
          actor: 'jarvis',
          category: 'tool',
          summary: `Spec path resolve skipped: ${message}`,
        });
      }
    }

    const brief = ctx.store.attachmentBrief();
    if (
      brief &&
      shouldForwardAttachments({
        agentId,
        goal: input.goal,
        ...(input.context !== undefined ? { context: input.context } : {}),
        ...(input.includeAttachments !== undefined
          ? { includeAttachments: input.includeAttachments }
          : {}),
        hasBrief: true,
      })
    ) {
      context = mergeDelegateContext(context, wrapAttachmentBrief(brief));
    }

    if (mode === 'async') {
      const jobs = ctx.store.jobs;
      if (!jobs) {
        throw new Error('jobs_unavailable: job runtime not configured');
      }
      try {
        // Brief must land before start() — the executor reads the agent lane immediately.
        recordDelegateBrief(ctx.store, {
          agentId,
          goal: input.goal,
          ...(context !== undefined ? { context } : {}),
        });
        const job = jobs.start({
          agent,
          goal: input.goal,
          ...(context !== undefined ? { context } : {}),
          project: ctx.project,
          sessionId: ctx.sessionId,
          harness: ctx.harness,
        });
        const pathHint = reservedFolder ?? resolvedPaths[0];
        return DelegateOutputSchema.parse({
          agentId,
          summary: pathHint
            ? `Job queued for ${agentId} → ${pathHint}. Acknowledge the user briefly — do not wait for the result in this turn.`
            : `Job queued for ${agentId}. Acknowledge the user briefly — do not wait for the result in this turn.`,
          evidence: [
            ...(reservedFolder ? [`reserved:${reservedFolder}`] : []),
            ...resolvedPaths.map((p) => `resolved:${p}`),
          ],
          rawExcerpt: '',
          ok: true,
          mode: 'async',
          jobId: job.id,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'job_failed';
        if (message.startsWith('job_busy')) {
          const detail = message.replace(/^job_busy:\s*/, '').trim();
          return DelegateOutputSchema.parse({
            agentId,
            summary:
              detail !== ''
                ? `${detail}. Tell the user briefly to wait or cancel a running job.`
                : 'Job capacity is full. Tell the user briefly to wait or cancel a running job.',
            evidence: [],
            rawExcerpt: '',
            ok: false,
            mode: 'async',
          });
        }
        throw err;
      }
    }

    // sync path (debug / tests)
    recordDelegateBrief(ctx.store, {
      agentId,
      goal: input.goal,
      ...(context !== undefined ? { context } : {}),
    });
    const profile = ctx.harness.resolveProfile(agent.modelProfileId);
    const plan = TaskPlanSchema.parse({
      goal: input.goal,
      assumptions: context ? [context] : [],
      steps: [{ id: 'delegate-1', title: 'Execute delegated goal' }],
      selectedAgent: agentId,
      requestedTools: [],
      risk: 'low',
      successCriteria: ['no_tool_errors'],
    });

    ctx.onEvent?.({
      type: 'agent.delegated',
      agentId,
      goal: input.goal,
    });

    let assistantText = '';
    const evidence: string[] = [];
    const harness = ctx.harness;

    const { runAgentExecutor } = await import('../harness/executor.js');
    const generator = runAgentExecutor({
      agent,
      plan,
      project: ctx.project,
      sessionId: ctx.sessionId,
      store: ctx.store,
      provider: harness.provider,
      profile,
      signal: ctx.signal,
      ...(harness.permissions !== undefined
        ? { permissions: harness.permissions }
        : {}),
    });

    let step = await generator.next();
    while (!step.done) {
      const ev = step.value;
      if (ev.type === 'text.delta') {
        assistantText += ev.text;
      }
      if (
        ev.type === 'tool.called' ||
        ev.type === 'tool.completed' ||
        ev.type === 'audit.logged' ||
        ev.type === 'permission.requested' ||
        ev.type === 'permission.resolved' ||
        ev.type === 'permission.receipt' ||
        ev.type === 'plan.step.started' ||
        ev.type === 'plan.step.completed' ||
        ev.type === 'brain.node.read'
      ) {
        ctx.onEvent?.(ev);
      }
      if (ev.type === 'tool.called') {
        evidence.push(ev.call.toolName);
      }
      if (ev.type === 'tool.completed' && ev.result.status === 'ok') {
        const name = evidence[evidence.length - 1];
        if (name) evidence.push(`${name}:ok`);
      }
      step = await generator.next();
    }

    const exec = step.value;
    const summary =
      assistantText.trim() !== ''
        ? assistantText.trim()
        : exec.toolResults.length > 0
          ? `Specialist ${agentId} finished with ${String(exec.toolResults.length)} tool result(s).`
          : `Specialist ${agentId} finished without a written summary.`;

    const uniqueEvidence = [...new Set(evidence)].slice(0, 24);
    const ok = !exec.cancelled && exec.toolErrors.length === 0 && !exec.maxStepsHit;

    ctx.onEvent?.({
      type: 'agent.completed',
      agentId,
      ok,
      summary: excerpt(summary, 240),
    });

    if (ok) {
      recordDelegateResult(ctx.store, {
        agentId,
        goal: input.goal,
        summary: excerpt(summary, 400),
        body: excerpt(summary, 2_500),
      });
    }

    return DelegateOutputSchema.parse({
      agentId,
      summary: excerpt(summary, 1_600),
      evidence: uniqueEvidence,
      rawExcerpt: excerpt(summary, 800),
      ok,
      mode: 'sync',
    });
  },
};
