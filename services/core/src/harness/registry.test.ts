import { describe, expect, it } from 'vitest';
import { getAgentDefinition, listDelegatableAgents } from './registry.js';

describe('agent registry — web specialist', () => {
  it('registers web with browser_session only', () => {
    const web = getAgentDefinition('web');
    expect(web.allowedTools).toEqual(['browser_session']);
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
        'delegate',
        'mongo_query',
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
  });
});
