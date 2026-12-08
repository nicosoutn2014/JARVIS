import { describe, expect, it } from 'vitest';
import { MockProvider, getProfile } from '@jarvis/model-gateway';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';
import { createPermissionEngine } from '@jarvis/permissions';
import { createJobRuntime } from '../jobs/runtime.js';
import { createCoreStore } from '../store.js';
import { extractLeakedToolCalls, extractOpsBriefSpoken, runChat } from './orchestrator.js';
import { emptyAfterToolsNudgeMessage } from './system-prompt.js';

const KNOWN = ['brain_search', 'search_text', 'read_file', 'list_files'];

describe('extractLeakedToolCalls', () => {
  it('recovers a bare JSON tool call written as text', () => {
    const text =
      'Voy a buscar. {"name": "brain_search", "arguments": {"query": "cancelación", "limit": 5}}';
    const calls = extractLeakedToolCalls(text, KNOWN);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      name: 'brain_search',
      arguments: { query: 'cancelación', limit: 5 },
    });
  });

  it('recovers a Hermes <tool_call> block', () => {
    const text = '<tool_call>\n{"name": "search_text", "arguments": {"query": "numCtx"}}\n</tool_call>';
    const calls = extractLeakedToolCalls(text, KNOWN);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'search_text', arguments: { query: 'numCtx' } });
  });

  it('accepts the parameters key as an alias for arguments', () => {
    const calls = extractLeakedToolCalls('{"name":"read_file","parameters":{"path":"a.ts"}}', KNOWN);
    expect(calls[0]).toMatchObject({ name: 'read_file', arguments: { path: 'a.ts' } });
  });

  it('ignores unknown tool names and ordinary prose', () => {
    expect(extractLeakedToolCalls('The "name" of the file is foo.', KNOWN)).toHaveLength(0);
    expect(extractLeakedToolCalls('{"name": "not_a_tool", "arguments": {}}', KNOWN)).toHaveLength(0);
    expect(extractLeakedToolCalls('just a normal answer with no calls', KNOWN)).toHaveLength(0);
  });
});

describe('ops_brief silent-turn guards', () => {
  it('extracts spokenOutline and ignores skips', () => {
    expect(
      extractOpsBriefSpoken({
        ok: true,
        spokenOutline: '  Twelve bookings today. One P0 on Sentry.  ',
      }),
    ).toBe('Twelve bookings today. One P0 on Sentry.');
    expect(
      extractOpsBriefSpoken({
        spokenOutline: 'Skipped unsolicited brief (recently briefed; no P0 override).',
      }),
    ).toBeUndefined();
  });

  it('nudge insists on a spoken reply after tools', () => {
    expect(emptyAfterToolsNudgeMessage()).toMatch(/no spoken reply/i);
    expect(emptyAfterToolsNudgeMessage()).toMatch(/spokenOutline/i);
    expect(emptyAfterToolsNudgeMessage()).toMatch(/verbatim/i);
  });
});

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
    const spoken = events
      .filter((e): e is Extract<(typeof events)[number], { type: 'text.delta' }> => e.type === 'text.delta')
      .map((e) => e.text)
      .join('');
    // Tool-round preambles must stay silent; only the post-tool answer streams.
    expect(spoken).not.toMatch(/Let me inspect the project structure/i);
    expect(spoken).toMatch(/Based on the project files/i);
  });

  it('streams a findings checkpoint when the tool-round budget is exhausted', async () => {
    const dir = await (async () => {
      const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
      const os = await import('node:os');
      const path = await import('node:path');
      const { canonicalizeRoot } = await import('@jarvis/project-sandbox');
      const d = await mkdtemp(path.join(os.tmpdir(), 'jarvis-chat-budget-'));
      await mkdir(path.join(d, 'src'));
      await writeFile(path.join(d, 'src', 'a.txt'), 'hello', 'utf8');
      return canonicalizeRoot(d);
    })();

    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'chat-budget',
      rootPath: dir,
      selectedAt: new Date().toISOString(),
    });
    const store = createCoreStore();
    const provider = new MockProvider();
    const texts: string[] = [];
    const events = [];
    for await (const e of runChat({
      project,
      sessionId: project.id,
      store,
      provider,
      profile: getProfile('mock'),
      userMessage: 'Inspect the project deeply',
      signal: new AbortController().signal,
      permissions: createPermissionEngine(),
      maxToolRounds: 1,
    })) {
      events.push(e);
      if (e.type === 'text.delta') texts.push(e.text);
    }

    expect(events.some((e) => e.type === 'error' && e.code === 'max_tool_rounds')).toBe(true);
    const checkpoint = texts.join('');
    expect(checkpoint).toMatch(/tool budget/i);
    expect(checkpoint).toMatch(/Findings:/i);
    expect(checkpoint).toMatch(/list_files/i);
  });

  it('folds older tool rounds once the transcript outgrows the window', async () => {
    const ROUNDS = 6;
    const dir = await (async () => {
      const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
      const os = await import('node:os');
      const path = await import('node:path');
      const { canonicalizeRoot } = await import('@jarvis/project-sandbox');
      const d = await mkdtemp(path.join(os.tmpdir(), 'jarvis-chat-compact-'));
      await mkdir(path.join(d, 'src'));
      for (let i = 0; i < ROUNDS; i++) {
        await writeFile(path.join(d, 'src', `a${String(i)}.txt`), 'x'.repeat(3_000), 'utf8');
      }
      return canonicalizeRoot(d);
    })();

    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'chat-compact',
      rootPath: dir,
      selectedAt: new Date().toISOString(),
    });
    const store = createCoreStore();
    const provider = new MockProvider();
    // Distinct paths so dedup does not collapse the rounds instead.
    for (let i = 0; i < ROUNDS; i++) {
      provider.enqueue({
        events: [
          {
            type: 'tool_call',
            call: {
              id: `r${String(i)}`,
              name: 'read_file',
              arguments: { path: `src/a${String(i)}.txt` },
            },
          },
        ],
      });
    }
    provider.enqueue({
      events: [
        { type: 'text.delta', text: 'All read.' },
        { type: 'usage', promptTokens: 6000, completionTokens: 20, totalTokens: 6020 },
      ],
    });

    const compactions: Array<{ rounds: number; totalRounds: number; contextChars: number }> = [];
    const usage: Array<{ contextChars?: number; contextBudget?: number; promptTokens?: number }> =
      [];
    for await (const e of runChat({
      project,
      sessionId: project.id,
      store,
      provider,
      profile: getProfile('mock'),
      // runChat resolves the agent's own profile, so pin it or jarvis would run
      // on opencode-kimi's 48k window and never reach the budget here.
      resolveProfile: () => getProfile('mock'),
      userMessage: 'Read every file',
      signal: new AbortController().signal,
      permissions: createPermissionEngine(),
    })) {
      if (e.type === 'context.compacted') compactions.push(e);
      if (e.type === 'model.usage') usage.push(e);
    }

    // A first-class event, not a `status` line: the UI needs it to survive the
    // next round, which would otherwise overwrite the status immediately.
    expect(compactions.length).toBeGreaterThan(0);
    expect(compactions[0]!.rounds).toBeGreaterThan(0);
    expect(compactions[0]!.contextChars).toBeGreaterThan(0);
    // Cumulative across passes, so the UI can key entries without collisions.
    expect(compactions.at(-1)!.totalRounds).toBeGreaterThanOrEqual(compactions[0]!.totalRounds);

    // Pressure rides on the usage event against the budget that governs folding —
    // not numCtx, which would sit calm while rounds were already being folded.
    expect(usage.length).toBeGreaterThan(0);
    expect(usage[0]!.contextBudget).toBe(getProfile('mock').maxContextChars);
    expect(usage[0]!.contextChars).toBeGreaterThan(0);
    expect(usage[0]!.promptTokens).toBe(6000);

    const finished = store.recentAudit(200).find((e) => e.summary.startsWith('Chat finished'));
    expect(finished).toBeDefined();
    expect(Number(Reflect.get(finished!.data ?? {}, 'compactedRounds'))).toBeGreaterThan(0);
    expect(Number(Reflect.get(finished!.data ?? {}, 'contextChars'))).toBeGreaterThan(0);
  });

  it('nudges a fake specialist ACK into a real delegate turn', async () => {
    const dir = await (async () => {
      const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
      const os = await import('node:os');
      const path = await import('node:path');
      const { canonicalizeRoot } = await import('@jarvis/project-sandbox');
      const d = await mkdtemp(path.join(os.tmpdir(), 'jarvis-chat-delegate-'));
      await mkdir(path.join(d, 'src'));
      await writeFile(path.join(d, 'src', 'a.txt'), 'hello', 'utf8');
      return canonicalizeRoot(d);
    })();

    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'chat-delegate',
      rootPath: dir,
      selectedAt: new Date().toISOString(),
    });
    const store = createCoreStore();
    const provider = new MockProvider();
    provider.enqueue({
      events: [{ type: 'text.delta', text: "Sure thing — Spec's on the FIX; I'll ping you." }],
    });
    provider.enqueue({
      events: [{ type: 'text.delta', text: 'On it — Spec is drafting. I will ping you.' }],
    });

    const statuses: string[] = [];
    const texts: string[] = [];
    for await (const e of runChat({
      project,
      sessionId: project.id,
      store,
      provider,
      profile: getProfile('mock'),
      resolveProfile: () => getProfile('mock'),
      userMessage: 'dale',
      history: [
        { role: 'user', content: 'Write a Spec for the City filter on Chef.' },
        {
          role: 'assistant',
          content: 'Got it — Spec for a City filter on Chef. Shall I send that to Spec?',
        },
      ],
      signal: new AbortController().signal,
      permissions: createPermissionEngine(),
    })) {
      if (e.type === 'status') statuses.push(e.message);
      if (e.type === 'text.delta') texts.push(e.text);
    }

    expect(statuses.some((s) => /Handing off to Spec/i.test(s))).toBe(true);
    const spoken = texts.join('');
    expect(spoken).toMatch(/Spec is drafting/i);
    expect(spoken).not.toMatch(/Sure thing/i);
  });

  it('ends the chat turn as soon as async delegate returns a jobId', async () => {
    const dir = await (async () => {
      const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
      const os = await import('node:os');
      const path = await import('node:path');
      const { canonicalizeRoot } = await import('@jarvis/project-sandbox');
      const d = await mkdtemp(path.join(os.tmpdir(), 'jarvis-chat-ack-'));
      await mkdir(path.join(d, 'src'));
      await writeFile(path.join(d, 'src', 'a.txt'), 'hello', 'utf8');
      return canonicalizeRoot(d);
    })();

    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'chat-ack',
      rootPath: dir,
      selectedAt: new Date().toISOString(),
    });
    const session = SessionSchema.parse({
      id: '5e8e4b2f-0c3d-4f6a-9b7e-2d3c4b5e6f70',
      projectId: project.id,
      startedAt: new Date().toISOString(),
      status: 'active',
    });
    const store = createCoreStore();
    store.setProject(project, session);
    store.setJobs(createJobRuntime(store));
    const provider = new MockProvider();
    provider.enqueue({
      events: [
        {
          type: 'tool_call',
          call: {
            id: 'dlg-1',
            name: 'delegate',
            arguments: { agentId: 'spec', goal: 'Draft a City filter spec', mode: 'async' },
          },
        },
      ],
    });

    const texts: string[] = [];
    const toolNames: string[] = [];
    const events = [];
    for await (const e of runChat({
      project,
      sessionId: session.id,
      store,
      provider,
      profile: getProfile('mock'),
      resolveProfile: () => getProfile('mock'),
      userMessage: 'Send that to Spec',
      signal: new AbortController().signal,
      permissions: createPermissionEngine(),
    })) {
      events.push(e);
      if (e.type === 'text.delta') texts.push(e.text);
      if (e.type === 'tool.called') toolNames.push(e.call.toolName);
    }

    expect(events.at(-1)).toMatchObject({ type: 'done', finishReason: 'stop' });
    expect(toolNames).toEqual(['delegate']);
    expect(texts.join('')).toMatch(/Spec's working/);
    expect(store.jobs?.list().some((j) => j.agentId === 'spec')).toBe(true);
    for (const job of store.jobs?.list() ?? []) {
      store.jobs?.cancel(job.id);
    }
  });
});
