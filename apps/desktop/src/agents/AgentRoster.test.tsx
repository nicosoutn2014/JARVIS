import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { JarvisJob } from '@jarvis/contracts';
import { AgentRoster, FALLBACK_AGENTS } from './AgentRoster.js';

const now = '2026-08-01T02:00:00.000Z';

function job(partial: Partial<JarvisJob> & Pick<JarvisJob, 'agentId' | 'status'>): JarvisJob {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    goal: 'Write a live clock for the map bar',
    projectId: '22222222-2222-4222-8222-222222222222',
    createdAt: now,
    updatedAt: now,
    log: [
      { at: now, kind: 'status', message: 'Running' },
      { at: now, kind: 'tool', message: '→ list_files' },
      { at: now, kind: 'warn', message: 'max_steps: Agent stopped after 12 steps' },
    ],
    summary: 'max_steps: Agent stopped after 12 steps',
    ok: false,
    ...partial,
  };
}

describe('AgentRoster', () => {
  it('includes Spec and Web in the fallback roster', () => {
    expect(FALLBACK_AGENTS.some((a) => a.id === 'spec')).toBe(true);
    expect(FALLBACK_AGENTS.some((a) => a.id === 'web')).toBe(true);
    const html = renderToStaticMarkup(
      <AgentRoster
        agents={[]}
        jobs={[]}
        activeAgentId={null}
        selectedAgentId={null}
        onSelectAgent={() => undefined}
      />,
    );
    expect(html).toContain('Spec');
    expect(html).toContain('Web');
    expect(html).toContain('Developer');
  });

  it('marks a busy Spec chip and shows the activity flyout on select', () => {
    const html = renderToStaticMarkup(
      <AgentRoster
        agents={FALLBACK_AGENTS}
        jobs={[job({ agentId: 'spec', status: 'running' })]}
        activeAgentId="spec"
        selectedAgentId="spec"
        onSelectAgent={vi.fn()}
        onCancelJob={vi.fn()}
      />,
    );
    expect(html).toContain('data-busy="true"');
    expect(html).toContain('agent-job-panel');
    expect(html).toContain('Write a live clock');
    expect(html).toContain('max_steps');
    expect(html).toContain('list_files');
    expect(html).toContain('Cancel job');
  });

  it('shows the specialist LLM from core agents (no hardcoded model fallback)', () => {
    const html = renderToStaticMarkup(
      <AgentRoster
        agents={[
          {
            id: 'coding',
            displayName: 'Developer',
            purpose: 'Implement',
            model: 'grok-4.5',
            modelDisplayName: 'Grok 4.5 (OpenCode Go)',
            provider: 'opencode',
          },
        ]}
        jobs={[]}
        activeAgentId={null}
        selectedAgentId="coding"
        onSelectAgent={vi.fn()}
      />,
    );
    expect(html).toContain('grok-4.5');
    expect(html).toContain('agent-chip-model');
    expect(html).toContain('agent-job-model');
    expect(html).toContain('LLM');
    expect(html).toContain('opencode');
  });

  it('omits invented model labels while agents are still loading', () => {
    const html = renderToStaticMarkup(
      <AgentRoster
        agents={[]}
        jobs={[]}
        activeAgentId={null}
        selectedAgentId="jarvis"
        onSelectAgent={vi.fn()}
      />,
    );
    expect(html).not.toContain('agent-chip-model');
    expect(html).toContain('loading…');
  });

  it('marks a failed chip after a failed job', () => {
    const html = renderToStaticMarkup(
      <AgentRoster
        agents={FALLBACK_AGENTS}
        jobs={[job({ agentId: 'spec', status: 'failed' })]}
        activeAgentId={null}
        selectedAgentId={null}
        onSelectAgent={() => undefined}
      />,
    );
    expect(html).toContain('data-failed="true"');
  });
});
