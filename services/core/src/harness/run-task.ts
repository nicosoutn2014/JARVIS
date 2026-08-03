import type {
  JarvisEvent,
  ModelProfile,
  Project,
  TaskPlan,
  VerificationOutcome,
} from '@jarvis/contracts';
import type { ModelProvider } from '@jarvis/model-gateway';
import { getProfile } from '@jarvis/model-gateway';
import type { PermissionEngine } from '@jarvis/permissions';
import type { CoreStore } from '../store.js';
import { runAgentExecutor, type ExecutorEvent } from './executor.js';
import type { Planner } from './planner.js';
import { createLlmPlanner } from './planner.js';
import { getAgentDefinition } from './registry.js';
import { verifyPlan } from './verifier.js';

export type TaskStreamEvent =
  | ExecutorEvent
  | { type: 'plan.created'; plan: TaskPlan }
  | Extract<JarvisEvent, { type: 'verification.completed' | 'agent.delegated' | 'agent.completed' }>
  | { type: 'done'; finishReason: string; outcome?: VerificationOutcome };

export interface RunTaskOptions {
  goal: string;
  project: Project;
  sessionId: string;
  store: CoreStore;
  provider: ModelProvider;
  profile: ModelProfile;
  signal: AbortSignal;
  permissions?: PermissionEngine;
  planner?: Planner;
  /** Resolve per-agent profiles (OpenCode → local fallback). */
  resolveProfile?: (profileId: string) => ModelProfile;
}

/**
 * User → Jarvis planner → permission-gated executor → verifier.
 * Specialist agents cannot recurse: only this orchestrator selects an agent.
 */
export async function* runTask(options: RunTaskOptions): AsyncIterable<TaskStreamEvent> {
  const planner =
    options.planner ??
    createLlmPlanner({
      provider: options.provider,
      profile: options.profile,
    });

  yield { type: 'status', message: 'Planning…' };

  let plan: TaskPlan;
  try {
    plan = await planner.plan(options.goal, options.signal);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'planner_failed';
    yield { type: 'error', code: 'planner_failed', message };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  if (options.signal.aborted) {
    yield { type: 'error', code: 'cancelled', message: 'Cancelled' };
    yield { type: 'done', finishReason: 'cancel' };
    return;
  }

  yield { type: 'plan.created', plan };
  options.store.appendAudit({
    sessionId: options.sessionId,
    actor: 'jarvis',
    category: 'model',
    summary: `Plan created for agent ${plan.selectedAgent}`,
    data: {
      goal: plan.goal,
      selectedAgent: plan.selectedAgent,
      risk: plan.risk,
      steps: plan.steps.length,
    },
  });

  let agent;
  try {
    agent = getAgentDefinition(plan.selectedAgent);
  } catch (err: unknown) {
    yield {
      type: 'error',
      code: 'unknown_agent',
      message: err instanceof Error ? err.message : 'unknown_agent',
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  // Per-agent model profile (with optional runtime fallback when cloud is offline).
  let profile = options.profile;
  try {
    profile = options.resolveProfile
      ? options.resolveProfile(agent.modelProfileId)
      : agent.modelProfileId !== options.profile.id
        ? getProfile(agent.modelProfileId)
        : options.profile;
  } catch {
    profile = options.profile;
  }

  yield {
    type: 'agent.delegated',
    agentId: agent.id,
    goal: plan.goal,
  };

  const executor = runAgentExecutor({
    agent,
    plan,
    project: options.project,
    sessionId: options.sessionId,
    store: options.store,
    provider: options.provider,
    profile,
    signal: options.signal,
    ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
  });

  let evidence = await executor.next();
  while (!evidence.done) {
    yield evidence.value;
    evidence = await executor.next();
  }

  const finalEvidence = evidence.value;
  yield {
    type: 'agent.completed',
    agentId: agent.id,
    ok: !finalEvidence.cancelled && finalEvidence.toolErrors.length === 0,
  };
  if (finalEvidence.cancelled || options.signal.aborted) {
    yield { type: 'done', finishReason: 'cancel', outcome: 'failed' };
    return;
  }

  yield { type: 'status', message: 'Verifying…' };
  const verification = await verifyPlan(options.project.rootPath, plan, finalEvidence);
  yield { type: 'verification.completed', result: verification };
  options.store.appendAudit({
    sessionId: options.sessionId,
    actor: 'system',
    category: 'model',
    summary: verification.summary,
    data: { outcome: verification.outcome, criteria: verification.criteria.length },
  });

  // Brief user-facing wrap-up without private reasoning. `unverified` is
  // reported as such rather than as success — claiming otherwise would be the
  // false certainty the harness exists to prevent.
  //
  // Separated by a blank line: the agent's own closing text streamed just
  // before this, and the two must not run together — the agent may well have
  // claimed success that this line is about to contradict.
  const wrap =
    verification.outcome === 'passed'
      ? `Done. ${verification.summary}`
      : verification.outcome === 'unverified'
        ? `Finished, but I could not verify it. ${verification.summary}`
        : `Finished with issues. ${verification.summary}`;
  yield { type: 'text.delta', text: `\n\n${wrap}` };
  yield {
    type: 'done',
    finishReason: verification.outcome === 'passed' ? 'stop' : 'error',
    outcome: verification.outcome,
  };
}
