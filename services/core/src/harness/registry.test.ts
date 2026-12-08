import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getAgentDefinition, listDelegatableAgents } from './registry.js';

describe('agent registry — JARVIS_MODEL_PROFILE override', () => {
  const key = 'JARVIS_MODEL_PROFILE';
  let prev: string | undefined;

  beforeEach(() => {
    prev = process.env[key];
    delete process.env[key];
  });
  afterEach(() => {
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  });

  it('defaults Jarvis/Coding to opencode-kimi', () => {
    expect(getAgentDefinition('jarvis').modelProfileId).toBe('opencode-kimi');
    expect(getAgentDefinition('coding').modelProfileId).toBe('opencode-kimi');
  });

  it('remaps Jarvis/Coding to opencode-grok when env is set', () => {
    process.env[key] = 'opencode-grok';
    expect(getAgentDefinition('jarvis').modelProfileId).toBe('opencode-grok');
    expect(getAgentDefinition('coding').modelProfileId).toBe('opencode-grok');
    // Specialists keep their own profiles.
    expect(getAgentDefinition('stats').modelProfileId).not.toBe('opencode-grok');
  });

  it('listAgentDefinitions applies the same profile override (UI /v1/agents)', async () => {
    const { listAgentDefinitions } = await import('./registry.js');
    process.env[key] = 'opencode-grok';
    const jarvis = listAgentDefinitions().find((a) => a.id === 'jarvis');
    expect(jarvis?.modelProfileId).toBe('opencode-grok');
  });
});

describe('agent registry — web specialist', () => {
  it('registers web with browser_session + open_urls', () => {
    const web = getAgentDefinition('web');
    expect(web.allowedTools).toEqual(['browser_session', 'open_urls']);
    expect(listDelegatableAgents().some((a) => a.id === 'web')).toBe(true);
  });

  it('keeps browser_session off project writers/readers', () => {
    for (const id of ['coding', 'architecture', 'documentation', 'discovery', 'spec', 'stats'] as const) {
      expect(getAgentDefinition(id).allowedTools).not.toContain('browser_session');
    }
  });
});

describe('agent registry — jarvis companion tools', () => {
  it('gives Jarvis read/ops toolbox for in-turn dig-ins (Phase 1)', () => {
    const jarvis = getAgentDefinition('jarvis');
    expect(jarvis.allowedTools).toEqual(
      expect.arrayContaining([
        'sentry_issues',
        'ops_brief',
        'brain_search',
        'search_text',
        'read_file',
        'read_attachment',
        'delegate',
        'mongo_query',
        'mongo_schema',
        'present_result',
        'save_result_panel',
        'open_urls',
        'cloudwatch_logs',
        'stats_collect',
        'git_status',
        'git_diff',
        'git_log',
        'read_service_logs',
      ]),
    );
    expect(jarvis.maxSteps).toBe(48);
    expect(jarvis.allowedTools).not.toContain('browser_session');
    expect(jarvis.allowedTools).not.toContain('write_patch');
    expect(jarvis.allowedTools).not.toContain('run_command');
    expect(getAgentDefinition('stats').allowedTools).toContain('mongo_query');
    expect(getAgentDefinition('stats').allowedTools).toContain('mongo_schema');
    expect(getAgentDefinition('stats').allowedTools).toContain('save_result_panel');
  });
});
