import { describe, expect, it } from 'vitest';
import { MockProvider, getProfile } from '@jarvis/model-gateway';
import { ProjectSchema } from '@jarvis/contracts';
import { createPermissionEngine } from '@jarvis/permissions';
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
});
