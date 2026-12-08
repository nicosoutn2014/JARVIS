import type {
  AgentDefinition,
  ChatMessage,
  JarvisEvent,
  ModelProfile,
  Project,
  TaskPlan,
} from '@jarvis/contracts';
import { getProfile, type ModelProvider } from '@jarvis/model-gateway';
import type { PermissionEngine } from '@jarvis/permissions';
import {
  isWriterAgent,
  loadAgentPrompt,
  loadClicknchefDomainOrientation,
  loadSpecialistContract,
  shouldAttachClicknchefDomain,
} from '../agents/load.js';
import {
  compactMessages,
  createFoldState,
  estimateChars,
  perResultCap,
} from '../chat/context-budget.js';
import { extractLeakedToolCalls } from '../chat/leaked-tools.js';
import { buildProjectContext } from '../chat/system-prompt.js';
import { modelToolDefinitions } from '../chat/tool-schemas.js';
import { createToolDedup, dedupableToolNames } from '../chat/tool-dedup.js';
import type { CoreStore } from '../store.js';
import { formatAgentLaneForPrompt } from '../session-wm/memory.js';
import { invokeTool, listToolDeclarations } from '../tools/registry.js';
import type { ExecutionEvidence } from './verifier.js';

export type ExecutorEvent =
  | { type: 'status'; message: string }
  | { type: 'text.delta'; text: string }
  | Extract<
      JarvisEvent,
      | { type: 'tool.called' }
      | { type: 'tool.completed' }
      | { type: 'audit.logged' }
      | { type: 'permission.requested' }
      | { type: 'permission.resolved' }
      | { type: 'permission.receipt' }
      | { type: 'plan.step.started' }
      | { type: 'plan.step.completed' }
      | { type: 'brain.node.read' }
      | { type: 'context.compacted' }
    >
  | { type: 'error'; code: string; message: string };

export interface RunAgentOptions {
  agent: AgentDefinition;
  plan: TaskPlan;
  project: Project;
  sessionId: string;
  store: CoreStore;
  provider: ModelProvider;
  profile: ModelProfile;
  signal: AbortSignal;
  permissions?: PermissionEngine;
  /** Extra tools to withhold even if the agent allowlist includes them. */
  toolAllowlist?: readonly string[];
}

function isStreamable(ev: JarvisEvent): ev is Extract<ExecutorEvent, JarvisEvent> {
  return (
    ev.type === 'tool.called' ||
    ev.type === 'tool.completed' ||
    ev.type === 'audit.logged' ||
    ev.type === 'permission.requested' ||
    ev.type === 'permission.resolved' ||
    ev.type === 'permission.receipt' ||
    ev.type === 'plan.step.started' ||
    ev.type === 'plan.step.completed' ||
    ev.type === 'brain.node.read'
  );
}

/**
 * Run one specialist agent under the plan's constraints.
 * Enforces maxSteps and the intersection of agent allowlist ∩ plan.requestedTools
 * (if requestedTools is non-empty) ∩ optional extra allowlist.
 */
export async function* runAgentExecutor(
  options: RunAgentOptions,
): AsyncGenerator<ExecutorEvent, ExecutionEvidence> {
  const allowed = resolveAllowedTools(options.agent, options.plan, options.toolAllowlist);
  const declarations = listToolDeclarations().filter((d) => allowed.has(d.name));
  const tools = modelToolDefinitions(declarations);
  const prompt = loadAgentPrompt(options.agent.id);

  const brief = [
    `Goal: ${options.plan.goal}`,
    options.plan.assumptions.length > 0
      ? `Context (follow exactly — includes reserved paths):\n${options.plan.assumptions.join('\n\n')}`
      : '',
    options.agent.id === 'spec'
      ? options.plan.assumptions.some((a) => /Reserved spec folder/i.test(a))
        ? 'Spec layout: write under specs/features/{TYPE}-{XXX}-slug/ (01–04 from _template) and update specs/features/README.md.'
        : 'This workspace is not SDD. Do not create specs/features/{TYPE}-… folders.'
      : '',
    `Success criteria:\n${options.plan.successCriteria.map((c) => `- ${c}`).join('\n')}`,
    `Plan steps:\n${options.plan.steps.map((s) => `- [${s.id}] ${s.title}`).join('\n')}`,
    'You cannot delegate to other agents. Complete this task yourself with the tools you have.',
    'Emit tools via the native tool-call channel — never as a JSON text blob in your answer.',
    'When finished, your LAST message must be only the SpecialistResult JSON from the shared contract.',
  ]
    .filter((s) => s !== '')
    .join('\n\n');

  const contract = loadSpecialistContract();
  const writerHint = isWriterAgent(options.agent.id)
    ? 'Your work may be verified on disk against artifacts you claim.'
    : 'Research/analysis agent: no filesystem post-check — your JSON status and summary are the close-out.';

  const foldState = createFoldState();
  const dedup = createToolDedup(dedupableToolNames(declarations));
  let compactedRounds = 0;
  const sessionLane = formatAgentLaneForPrompt(
    options.store.sessionWorkingMemory(),
    options.agent.id,
  );
  const domain =
    (options.agent.id === 'stats' || options.agent.id === 'jarvis') &&
    (await shouldAttachClicknchefDomain(options.project))
      ? loadClicknchefDomainOrientation()
      : undefined;

  let messages: ChatMessage[] = [
    { role: 'system', content: prompt.body },
    { role: 'system', content: `${contract.body}\n\n${writerHint}` },
    {
      role: 'system',
      content: buildProjectContext(
        options.project.displayName,
        options.project.rootPath,
        undefined,
        undefined,
        options.store.stats?.catalogText,
      ),
    },
    ...(domain !== undefined ? [{ role: 'system' as const, content: domain }] : []),
    ...(sessionLane !== '' ? [{ role: 'system' as const, content: sessionLane }] : []),
    { role: 'user', content: brief },
  ];

  const evidence: ExecutionEvidence = {
    assistantText: '',
    toolNames: [],
    toolResults: [],
    toolErrors: [],
    deniedTools: [],
    cancelled: false,
    stepsCompleted: 0,
    maxStepsHit: false,
  };
  let lastModelError: string | undefined;

  const deadline = Date.now() + options.agent.timeoutMs;
  yield { type: 'status', message: `Running agent ${options.agent.id}…` };

  for (let step = 0; step < options.agent.maxSteps; step++) {
    if (options.signal.aborted) {
      evidence.cancelled = true;
      yield { type: 'error', code: 'cancelled', message: 'Cancelled' };
      return evidence;
    }
    if (Date.now() > deadline) {
      evidence.maxStepsHit = true;
      yield { type: 'error', code: 'timeout', message: 'Agent timeout' };
      return evidence;
    }

    const stepId = options.plan.steps[step]?.id ?? `tool-round-${String(step + 1)}`;
    const stepTitle = options.plan.steps[step]?.title ?? `Tool round ${String(step + 1)}`;
    yield { type: 'plan.step.started', stepId, title: stepTitle };

    const pendingToolCalls: Array<{ id: string; name: string; arguments: unknown }> = [];
    let assistantText = '';
    let reasoningContent = '';
    let finishReason = 'stop';

    for await (const event of options.provider.chat(
      {
        profileId: options.profile.id,
        messages,
        tools,
        timeoutMs: options.profile.timeoutMs,
      },
      options.profile,
      { signal: options.signal },
    )) {
      if (event.type === 'text.delta') {
        assistantText += event.text;
        yield { type: 'text.delta', text: event.text };
      } else if (event.type === 'reasoning.delta') {
        // DeepSeek thinking — persist for round-trip; do not surface in UI/TTS.
        reasoningContent += event.text;
      } else if (event.type === 'tool_call') {
        pendingToolCalls.push({
          id: event.call.id,
          name: event.call.name,
          arguments: event.call.arguments,
        });
      } else if (event.type === 'done') {
        finishReason = event.finishReason;
      } else if (event.type === 'error') {
        lastModelError = `${event.code}: ${event.message}`;
        yield { type: 'error', code: event.code, message: event.message };
        if (event.code === 'cancelled') {
          evidence.cancelled = true;
          yield { type: 'plan.step.completed', stepId, title: stepTitle, ok: false };
          return evidence;
        }
      }
    }

    // Recover tool calls that local models emit as plain JSON text (same as chat).
    if (pendingToolCalls.length === 0) {
      const leaked = extractLeakedToolCalls(assistantText, [...allowed]);
      if (leaked.length > 0) {
        pendingToolCalls.push(...leaked);
        assistantText = '';
        finishReason = 'tool_calls';
      }
    }

    evidence.assistantText += assistantText;

    if (pendingToolCalls.length === 0) {
      if (finishReason === 'error' || lastModelError) {
        evidence.modelError = lastModelError ?? 'model_error';
      }
      yield {
        type: 'plan.step.completed',
        stepId,
        title: stepTitle,
        ok: finishReason !== 'error' && !evidence.modelError,
      };
      options.store.appendAudit({
        sessionId: options.sessionId,
        actor: 'jarvis',
        category: 'model',
        summary: `Agent ${options.agent.id} finished (${finishReason})`,
        data: {
          agentId: options.agent.id,
          promptVersion: `${prompt.id}@${String(prompt.version)}`,
          step: step + 1,
          contextChars: estimateChars(messages),
          compactedRounds,
          ...(evidence.modelError !== undefined ? { modelError: evidence.modelError } : {}),
        },
      });
      return evidence;
    }

    messages.push({
      role: 'assistant',
      content: assistantText,
      toolCalls: pendingToolCalls.map((c) => ({
        id: c.id,
        name: c.name,
        arguments: c.arguments,
      })),
      // DeepSeek V4 requires this on assistant+tool_calls turns.
      reasoningContent,
    });

    let stepOk = true;
    for (const call of pendingToolCalls) {
      // Identical repeat inside this run: replay a trimmed copy. Evidence was
      // already recorded by the first call, so nothing is counted twice here.
      const cached = dedup.lookup(call.name, call.arguments);
      if (cached) {
        messages.push({
          role: 'tool',
          content: cached.payload,
          toolCallId: call.id,
          name: call.name,
        });
        continue;
      }

      evidence.stepsCompleted += 1;
      evidence.toolNames.push(call.name);

      const buffer: ExecutorEvent[] = [];
      let wake: (() => void) | undefined;
      let finished = false;
      let invokedResult: Awaited<ReturnType<typeof invokeTool>> | undefined;

      const resultPromise = invokeTool({
        toolName: call.name,
        input: call.arguments,
        project: options.project,
        sessionId: options.sessionId,
        store: options.store,
        allowedTools: [...allowed],
        agentId: options.agent.id,
        harness: {
          provider: options.provider,
          resolveProfile: (id) => getProfile(id),
        },
        ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
        onEvent: (ev) => {
          if (isStreamable(ev)) {
            buffer.push(ev);
            wake?.();
          }
        },
      }).then((r) => {
        invokedResult = r;
        finished = true;
        wake?.();
        return r;
      });

      while (!finished || buffer.length > 0) {
        if (buffer.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          wake = undefined;
          continue;
        }
        yield buffer.shift()!;
      }
      await resultPromise;
      const invoked = invokedResult!;

      if (invoked.result.status === 'denied') {
        evidence.deniedTools.push(call.name);
        evidence.toolResults.push({ name: call.name, status: 'denied' });
        stepOk = false;
      } else if (invoked.result.status !== 'ok') {
        evidence.toolErrors.push(`${call.name}: ${invoked.result.error ?? invoked.result.status}`);
        evidence.toolResults.push({
          name: call.name,
          status: invoked.result.status,
        });
        stepOk = false;
      } else {
        evidence.toolResults.push({
          name: call.name,
          status: 'ok',
          output: invoked.result.output,
        });
      }

      const resultPayload =
        invoked.result.status === 'ok'
          ? JSON.stringify(invoked.result.output)
          : JSON.stringify({
              status: invoked.result.status,
              error: invoked.result.error,
            });
      const capped = truncate(resultPayload, perResultCap(options.profile));
      dedup.remember(call.name, call.arguments, capped, step + 1);
      messages.push({
        role: 'tool',
        content: capped,
        toolCallId: call.id,
        name: call.name,
      });
    }

    // Fold older rounds once the transcript outgrows the window. Whole rounds
    // only — a `tool` message without its `assistant` tool_calls is an orphan
    // the gateway rejects.
    const compacted = compactMessages(messages, {
      budget: options.profile.maxContextChars,
      state: foldState,
    });
    if (compacted.compactedRounds > 0) {
      messages = compacted.messages;
      compactedRounds += compacted.compactedRounds;
      yield {
        type: 'context.compacted',
        rounds: compacted.compactedRounds,
        totalRounds: compactedRounds,
        contextChars: estimateChars(messages),
      };
    }

    yield { type: 'plan.step.completed', stepId, title: stepTitle, ok: stepOk };

    if (step + 1 >= options.agent.maxSteps) {
      evidence.maxStepsHit = true;
      yield {
        type: 'error',
        code: 'max_steps',
        message: `Agent stopped after ${String(options.agent.maxSteps)} steps`,
      };
      return evidence;
    }
  }

  evidence.maxStepsHit = true;
  return evidence;
}

export function resolveAllowedTools(
  agent: AgentDefinition,
  plan: TaskPlan,
  extra?: readonly string[],
): Set<string> {
  let set = new Set(agent.allowedTools);
  if (plan.requestedTools.length > 0) {
    set = new Set(plan.requestedTools.filter((t) => set.has(t)));
    // If the planner asked only for disallowed tools, fall back to the agent allowlist
    // rather than running with an empty set (which would soft-lock the agent).
    if (set.size === 0) set = new Set(agent.allowedTools);
  }
  if (extra && extra.length > 0) {
    set = new Set([...set].filter((t) => extra.includes(t)));
  }
  return set;
}

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + '\n…[truncated]';
}
