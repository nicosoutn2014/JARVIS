import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';
import type { ModelProvider } from '@jarvis/model-gateway';
import { getProfile } from '@jarvis/model-gateway';
import { createCoreStore } from '../store.js';
import { getAgentDefinition } from '../harness/registry.js';
import { MAX_PARALLEL_JOBS_PER_PROJECT } from './job-limits.js';
import { executorMockControl } from './__test__/executor-mock-control.js';
import { createJobRuntime, maybeValidateOnlyAgent } from './runtime.js';

vi.mock('../harness/executor.js', () => ({
  runAgentExecutor: async function* (options: {
    signal: AbortSignal;
    agent: { id: string };
  }) {
    yield { type: 'plan.step.started', stepId: 's1', title: 'Execute delegated goal' };

    if (executorMockControl.mode === 'hold') {
      await new Promise<void>((resolve) => {
        if (options.signal.aborted) {
          resolve();
          return;
        }
        options.signal.addEventListener('abort', () => resolve(), { once: true });
      });
      return {
        cancelled: true,
        toolResults: [],
        toolErrors: [],
        maxStepsHit: false,
        assistantText: '',
        toolNames: [],
        deniedTools: [],
        stepsCompleted: 0,
      };
    }

    yield {
      type: 'tool.called',
      call: {
        id: '33333333-3333-4333-8333-333333333333',
        sessionId: '22222222-2222-4222-8222-222222222222',
        toolName: 'brain_search',
        input: {},
        requestedAt: new Date().toISOString(),
      },
    };
    yield {
      type: 'tool.completed',
      result: {
        toolCallId: '33333333-3333-4333-8333-333333333333',
        status: 'ok',
        durationMs: 12,
        truncated: false,
      },
    };
    yield { type: 'text.delta', text: 'Cancellation is 48h before the booking.' };
    yield {
      type: 'plan.step.completed',
      stepId: 's1',
      title: 'Execute delegated goal',
      ok: true,
    };
    return {
      cancelled: false,
      toolResults: [{ name: 'brain_search', status: 'ok' }],
      toolErrors: [],
      maxStepsHit: false,
      assistantText: 'Cancellation is 48h before the booking.',
      toolNames: ['brain_search'],
      deniedTools: [],
      stepsCompleted: 1,
    };
  },
}));

function setup() {
  const store = createCoreStore();
  const project = ProjectSchema.parse({
    id: '11111111-1111-4111-8111-111111111111',
    displayName: 'demo',
    rootPath: '/tmp/demo-job',
    selectedAt: new Date().toISOString(),
  });
  const session = SessionSchema.parse({
    id: '22222222-2222-4222-8222-222222222222',
    projectId: project.id,
    startedAt: new Date().toISOString(),
    status: 'active',
  });
  store.setProject(project, session);
  const jobs = createJobRuntime(store);
  store.setJobs(jobs);
  const provider = {
    id: 'mock',
    chat: async function* () {
      yield { type: 'text.delta', text: 'hi' };
      yield { type: 'message.completed', finishReason: 'stop' };
    },
    health: async () => ({ ok: true, provider: 'mock', checkedAt: new Date().toISOString() }),
  } as unknown as ModelProvider;
  const harness = {
    provider,
    resolveProfile: (id: string) => getProfile(id),
  };
  return { store, project, session, jobs, harness };
}

afterEach(() => {
  executorMockControl.mode = 'instant';
});

describe('createJobRuntime', () => {
  it('starts async job, emits events, and appends an assistant notice', async () => {
    const { store, project, session, jobs, harness } = setup();
    const events: string[] = [];
    store.subscribeEvents((ev) => events.push(ev.type));

    const job = jobs.start({
      agent: getAgentDefinition('discovery'),
      goal: 'Find cancellation policy',
      project,
      sessionId: session.id,
      harness,
    });

    expect(job.status).toBe('queued');
    expect(jobs.hasRunning(project.id)).toBe(true);

    await vi.waitFor(
      () => {
        const latest = jobs.get(job.id);
        expect(latest?.status).toBe('done');
      },
      { timeout: 5_000 },
    );

    expect(events).toContain('job.queued');
    expect(events).toContain('job.started');
    expect(events).toContain('job.completed');
    expect(events).toContain('agent.delegated');
    expect(events).toContain('agent.completed');

    const history = store.chatHistory();
    expect(history.some((m) => m.role === 'assistant' && /Discovery/i.test(m.content))).toBe(
      true,
    );

    const finished = jobs.get(job.id);
    expect(finished?.log.some((e) => e.kind === 'status' && /Running/i.test(e.message))).toBe(
      true,
    );
    expect(finished?.log.some((e) => e.kind === 'tool' && e.message.includes('brain_search'))).toBe(
      true,
    );
    expect(finished?.log.some((e) => e.kind === 'status' && /Finished/i.test(e.message))).toBe(
      true,
    );
  });

  it(`allows up to ${String(MAX_PARALLEL_JOBS_PER_PROJECT)} distinct agents and blocks same-agent / over-cap`, () => {
    executorMockControl.mode = 'hold';
    const { project, session, jobs, harness } = setup();

    const a = jobs.start({
      agent: getAgentDefinition('discovery'),
      goal: 'brain lookup',
      project,
      sessionId: session.id,
      harness,
    });
    const b = jobs.start({
      agent: getAgentDefinition('spec'),
      goal: 'write feat',
      project,
      sessionId: session.id,
      harness,
    });
    const c = jobs.start({
      agent: getAgentDefinition('web'),
      goal: 'public docs',
      project,
      sessionId: session.id,
      harness,
    });

    expect(jobs.runningCount(project.id)).toBe(3);
    expect([a.agentId, b.agentId, c.agentId].sort()).toEqual(['discovery', 'spec', 'web']);

    expect(() =>
      jobs.start({
        agent: getAgentDefinition('discovery'),
        goal: 'duplicate discovery',
        project,
        sessionId: session.id,
        harness,
      }),
    ).toThrow(/job_busy: agent discovery/);

    expect(() =>
      jobs.start({
        agent: getAgentDefinition('stats'),
        goal: 'fourth agent',
        project,
        sessionId: session.id,
        harness,
      }),
    ).toThrow(/job_busy: max 3 parallel/);

    const cancelled = jobs.cancelRunning(project.id);
    expect(cancelled).toHaveLength(3);
    expect(jobs.runningCount(project.id)).toBe(0);
  });

  it('survives jobs.clear() while a job is still running (project switch)', async () => {
    executorMockControl.mode = 'hold';
    const { store, project, session, jobs, harness } = setup();

    const job = jobs.start({
      agent: getAgentDefinition('stats'),
      goal: 'Brief me',
      project,
      sessionId: session.id,
      harness,
    });

    await vi.waitFor(() => {
      expect(jobs.get(job.id)?.status).toBe('running');
    });

    // Mimic setProject / clearProject wiping the map mid-flight.
    expect(() => jobs.clear()).not.toThrow();
    expect(jobs.get(job.id)).toBeUndefined();

    // Let the abandoned async finalize — must not throw / crash.
    await new Promise((r) => setTimeout(r, 50));
    expect(jobs.list()).toHaveLength(0);
    expect(store.project?.id).toBe(project.id);
  });

  it('strips write tools for coding validate_only', () => {
    const coding = getAgentDefinition('coding');
    expect(coding.allowedTools).toContain('write_patch');
    const stripped = maybeValidateOnlyAgent(
      coding,
      'validate_only: review the Spec',
      'mode=validate_only',
    );
    expect(stripped.allowedTools).not.toContain('write_patch');
    expect(stripped.allowedTools).not.toContain('rename_path');
    expect(stripped.allowedTools).toContain('read_file');
    expect(maybeValidateOnlyAgent(coding, 'implement the fix').allowedTools).toContain(
      'write_patch',
    );
  });
});
