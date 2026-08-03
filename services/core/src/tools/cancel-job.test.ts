import { describe, expect, it, vi } from 'vitest';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';
import type { ModelProvider } from '@jarvis/model-gateway';
import { getProfile } from '@jarvis/model-gateway';
import { createCoreStore } from '../store.js';
import { getAgentDefinition } from '../harness/registry.js';
import { createJobRuntime } from '../jobs/runtime.js';
import { invokeTool } from './registry.js';

vi.mock('../harness/executor.js', () => ({
  runAgentExecutor: async function* () {
    // Hang until aborted so cancel can win.
    await new Promise<void>(() => undefined);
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
  },
}));

describe('cancel_job tool', () => {
  it('cancels the running project job when jobId is omitted', async () => {
    const store = createCoreStore();
    const project = ProjectSchema.parse({
      id: '11111111-1111-4111-8111-111111111111',
      displayName: 'demo',
      rootPath: '/tmp/demo-cancel',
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
        yield { type: 'message.completed', finishReason: 'stop' };
      },
      health: async () => ({ ok: true, provider: 'mock', checkedAt: new Date().toISOString() }),
    } as unknown as ModelProvider;

    const job = jobs.start({
      agent: getAgentDefinition('discovery'),
      goal: 'Find something',
      project,
      sessionId: session.id,
      harness: {
        provider,
        resolveProfile: (id) => getProfile(id),
      },
    });

    await vi.waitFor(() => {
      expect(jobs.get(job.id)?.status).toBe('running');
    });

    const { result } = await invokeTool({
      toolName: 'cancel_job',
      input: {},
      project,
      sessionId: session.id,
      store,
      allowedTools: ['cancel_job'],
    });

    expect(result.status).toBe('ok');
    expect(result.output).toMatchObject({
      summary: expect.stringMatching(/Cancelled Discovery/i),
    });
    expect(jobs.get(job.id)?.status).toBe('cancelled');
    expect(store.chatHistory().some((m) => /Cancel/i.test(m.content))).toBe(true);
  });
});
