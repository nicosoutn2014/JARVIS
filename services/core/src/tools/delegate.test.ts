import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';
import { MockProvider, getProfile } from '@jarvis/model-gateway';
import { createPermissionEngine } from '@jarvis/permissions';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { createJobRuntime } from '../jobs/runtime.js';
import { createCoreStore } from '../store.js';
import { invokeTool } from './registry.js';

async function tempProject(): Promise<{
  project: ReturnType<typeof ProjectSchema.parse>;
  sessionId: string;
  store: ReturnType<typeof createCoreStore>;
}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-delegate-'));
  await mkdir(path.join(dir, 'src'), { recursive: true });
  await writeFile(path.join(dir, 'src', 'hello.ts'), 'export const n = 1;\n', 'utf8');
  const root = await canonicalizeRoot(dir);
  const project = ProjectSchema.parse({
    id: '11111111-1111-4111-8111-111111111111',
    displayName: 'delegate-fixture',
    rootPath: root,
    selectedAt: new Date().toISOString(),
  });
  const session = SessionSchema.parse({
    id: '22222222-2222-4222-8222-222222222222',
    projectId: project.id,
    startedAt: new Date().toISOString(),
    status: 'active',
  });
  const store = createCoreStore();
  store.setProject(project, session);
  return { project, sessionId: session.id, store };
}

describe('delegate tool', () => {
  it('defaults to async and returns a jobId immediately', async () => {
    const { project, sessionId, store } = await tempProject();
    store.setJobs(createJobRuntime(store));
    const provider = new MockProvider();
    provider.enqueue({
      events: [
        { type: 'text.delta', text: 'src/hello.ts exports n.' },
        { type: 'done', finishReason: 'stop' },
      ],
    });

    const { result } = await invokeTool({
      toolName: 'delegate',
      input: {
        agentId: 'discovery',
        goal: 'Summarize src.',
      },
      project,
      sessionId,
      store,
      permissions: createPermissionEngine(),
      allowedTools: ['delegate'],
      harness: {
        provider,
        resolveProfile: () => getProfile('mock'),
      },
    });

    expect(result.status).toBe('ok');
    const output = result.output as {
      agentId: string;
      mode: string;
      jobId?: string;
      ok: boolean;
    };
    expect(output.mode).toBe('async');
    expect(output.jobId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(output.ok).toBe(true);
    expect(store.jobs?.get(output.jobId!)?.status).toMatch(/queued|running|done/);
  });

  it('runs a specialist synchronously when mode=sync', async () => {
    const { project, sessionId, store } = await tempProject();
    const provider = new MockProvider();
    provider.enqueue({
      events: [
        {
          type: 'tool_call',
          call: {
            id: 'c1',
            name: 'list_files',
            arguments: { path: 'src', maxDepth: 1 },
          },
        },
        { type: 'done', finishReason: 'tool_calls' },
      ],
    });
    provider.enqueue({
      events: [
        { type: 'text.delta', text: 'src/hello.ts exports n.' },
        { type: 'done', finishReason: 'stop' },
      ],
    });

    const events: Array<{ type: string }> = [];
    const { result } = await invokeTool({
      toolName: 'delegate',
      input: {
        agentId: 'developer',
        goal: 'List what is under src and summarize.',
        mode: 'sync',
      },
      project,
      sessionId,
      store,
      permissions: createPermissionEngine(),
      allowedTools: ['delegate'],
      harness: {
        provider,
        resolveProfile: () => getProfile('mock'),
      },
      onEvent: (ev) => {
        events.push(ev);
      },
    });

    expect(result.status).toBe('ok');
    const output = result.output as {
      agentId: string;
      summary: string;
      ok: boolean;
      evidence: string[];
      mode: string;
    };
    expect(output.mode).toBe('sync');
    expect(output.agentId).toBe('coding');
    expect(output.summary).toMatch(/hello\.ts|exports/i);
    expect(output.evidence.some((e) => e.includes('list_files'))).toBe(true);
    expect(events.some((e) => e.type === 'agent.delegated')).toBe(true);
    expect(events.some((e) => e.type === 'agent.completed')).toBe(true);
  });

  it('denies delegate when the agent allowlist excludes it', async () => {
    const { project, sessionId, store } = await tempProject();
    const { result } = await invokeTool({
      toolName: 'delegate',
      input: { agentId: 'discovery', goal: 'Find auth notes' },
      project,
      sessionId,
      store,
      allowedTools: ['list_files'],
      harness: {
        provider: new MockProvider(),
        resolveProfile: () => getProfile('mock'),
      },
    });
    expect(result.status).toBe('denied');
  });

  it('rejects unknown agents', async () => {
    const { project, sessionId, store } = await tempProject();
    const { result } = await invokeTool({
      toolName: 'delegate',
      input: { agentId: 'butler', goal: 'Serve tea' },
      project,
      sessionId,
      store,
      allowedTools: ['delegate'],
      harness: {
        provider: new MockProvider(),
        resolveProfile: () => getProfile('mock'),
      },
    });
    expect(result.status).toBe('error');
    expect(result.error).toMatch(/unknown_agent/);
  });

  it('injects the chat attachment extract when the goal mentions the file', async () => {
    const { project, sessionId, store } = await tempProject();
    store.setJobs(createJobRuntime(store));
    store.rememberAttachmentBrief('### remito.pdf\nACME 120 cajas');
    const { result } = await invokeTool({
      toolName: 'delegate',
      input: {
        agentId: 'developer',
        goal: 'Parse this remito into the existing extractor types.',
      },
      project,
      sessionId,
      store,
      permissions: createPermissionEngine(),
      allowedTools: ['delegate'],
      harness: {
        provider: new MockProvider(),
        resolveProfile: () => getProfile('mock'),
      },
    });
    expect(result.status).toBe('ok');
    const bodies =
      store
        .sessionWorkingMemory()
        ?.jarvis.entries.map((e) => e.body)
        .join('\n') ?? '';
    expect(bodies).toMatch(/Attached files from this chat/);
    expect(bodies).toContain('ACME 120 cajas');
  });

  it('skips the extract when includeAttachments is false', async () => {
    const { project, sessionId, store } = await tempProject();
    store.setJobs(createJobRuntime(store));
    store.rememberAttachmentBrief('### remito.pdf\nACME 120 cajas');
    const { result } = await invokeTool({
      toolName: 'delegate',
      input: {
        agentId: 'developer',
        goal: 'Ignore the attached remito.pdf and just list src.',
        includeAttachments: false,
      },
      project,
      sessionId,
      store,
      permissions: createPermissionEngine(),
      allowedTools: ['delegate'],
      harness: {
        provider: new MockProvider(),
        resolveProfile: () => getProfile('mock'),
      },
    });
    expect(result.status).toBe('ok');
    const bodies =
      store
        .sessionWorkingMemory()
        ?.jarvis.entries.map((e) => e.body)
        .join('\n') ?? '';
    expect(bodies).not.toMatch(/Attached files from this chat/);
  });

  it('never injects attachments into a web handoff', async () => {
    const { project, sessionId, store } = await tempProject();
    store.setJobs(createJobRuntime(store));
    store.rememberAttachmentBrief('### remito.pdf\nsecret-line-item');
    const { result } = await invokeTool({
      toolName: 'delegate',
      input: {
        agentId: 'web',
        goal: 'Search public docs about remito pdf formats',
        includeAttachments: true,
      },
      project,
      sessionId,
      store,
      permissions: createPermissionEngine(),
      allowedTools: ['delegate'],
      harness: {
        provider: new MockProvider(),
        resolveProfile: () => getProfile('mock'),
      },
    });
    expect(result.status).toBe('ok');
    const bodies =
      store
        .sessionWorkingMemory()
        ?.jarvis.entries.map((e) => e.body)
        .join('\n') ?? '';
    expect(bodies).not.toContain('secret-line-item');
    expect(bodies).not.toMatch(/Attached files from this chat/);
  });
});
