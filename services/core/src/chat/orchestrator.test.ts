import { describe, expect, it } from 'vitest';
import { MockProvider, getProfile } from '@jarvis/model-gateway';
import { ProjectSchema } from '@jarvis/contracts';
import { createPermissionEngine } from '@jarvis/permissions';
import { createCoreStore } from '../store.js';
import { runChat } from './orchestrator.js';

describe('runChat orchestrator', () => {
  it('routes mock tool calls through invokeTool and finishes with text', async () => {
    const dir = await (async () => {
      const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
      const os = await import('node:os');
      const path = await import('node:path');
      const { canonicalizeRoot } = await import('@jarvis/project-sandbox');
      const d = await mkdtemp(path.join(os.tmpdir(), 'jarvis-chat-'));
      await mkdir(path.join(d, 'src'));
      await writeFile(path.join(d, 'src', 'a.txt'), 'hello', 'utf8');
      return canonicalizeRoot(d);
    })();

    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'chat-fixture',
      rootPath: dir,
      selectedAt: new Date().toISOString(),
    });
    const store = createCoreStore();
    const provider = new MockProvider();
    const profile = getProfile('mock');
    const permissions = createPermissionEngine();

    const events = [];
    for await (const e of runChat({
      project,
      sessionId: project.id,
      store,
      provider,
      profile,
      userMessage: 'What is this project?',
      signal: new AbortController().signal,
      permissions,
    })) {
      events.push(e);
    }

    expect(events.some((e) => e.type === 'tool.called')).toBe(true);
    expect(events.some((e) => e.type === 'tool.completed')).toBe(true);
    expect(events.some((e) => e.type === 'text.delta')).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });
});
