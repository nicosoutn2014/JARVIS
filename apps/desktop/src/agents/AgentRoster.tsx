import type { JSX } from 'react';
import type { JarvisJob } from '@jarvis/contracts';

export interface AgentInfo {
  id: string;
  displayName: string;
  purpose: string;
  /** Effective model id from GET /v1/agents (after profile override + resolve). */
  model?: string;
  modelDisplayName?: string;
  provider?: string;
  modelFallback?: boolean;
}

/**
 * Name-only skeleton while `/v1/agents` loads. Never invent model ids here —
 * chips omit the LLM line until the core reports the real configured model.
 */
export const FALLBACK_AGENTS: AgentInfo[] = [
  { id: 'jarvis', displayName: 'Jarvis', purpose: '' },
  { id: 'coding', displayName: 'Developer', purpose: '' },
  { id: 'architecture', displayName: 'Architecture', purpose: '' },
  { id: 'discovery', displayName: 'Discovery', purpose: '' },
  { id: 'stats', displayName: 'Stats', purpose: '' },
  { id: 'documentation', displayName: 'Documentation', purpose: '' },
  { id: 'spec', displayName: 'Spec', purpose: '' },
  { id: 'web', displayName: 'Web', purpose: '' },
];

/** Compact model label for chips (strip registry tags / long suffixes). */
export function shortModelLabel(model: string | undefined): string {
  if (!model || model.trim() === '') return '';
  const base = model.split('/').pop() ?? model;
  return base.replace(/-instruct$/i, '').replace(/:latest$/i, '');
}

function latestJobForAgent(jobs: JarvisJob[], agentId: string): JarvisJob | undefined {
  return jobs.find((j) => j.agentId === agentId);
}

function isBusy(job: JarvisJob | undefined): boolean {
  return job?.status === 'queued' || job?.status === 'running';
}

function isFailed(job: JarvisJob | undefined): boolean {
  return job?.status === 'failed' || job?.status === 'cancelled';
}

function statusLabel(job: JarvisJob | undefined): string {
  if (!job) return 'idle';
  return job.status;
}

function truncate(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1)}…`;
}

/** Job summaries are already curated; if still long, keep the end (error/conclusion). */
function truncateSummary(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return `…${t.slice(-(max - 1)).trimStart()}`;
}

export interface AgentRosterProps {
  agents: AgentInfo[];
  jobs: JarvisJob[];
  activeAgentId: string | null;
  selectedAgentId: string | null;
  onSelectAgent: (agentId: string | null) => void;
  /** Cancel a queued/running job (desktop → POST /v1/jobs/:id/cancel). */
  onCancelJob?: (jobId: string) => void | Promise<void>;
  cancellingJobId?: string | null;
}

export function AgentRoster(props: AgentRosterProps): JSX.Element {
  const list = props.agents.length > 0 ? props.agents : FALLBACK_AGENTS;
  const selected =
    props.selectedAgentId !== null
      ? (latestJobForAgent(props.jobs, props.selectedAgentId) ?? null)
      : null;
  const selectedAgent = list.find((a) => a.id === props.selectedAgentId);

  return (
    <aside className="agent-roster" aria-label="Agents">
      <div className="agent-roster-chips">
        {list.map((agent) => {
          const job = latestJobForAgent(props.jobs, agent.id);
          const busy = isBusy(job);
          const failed = !busy && isFailed(job);
          const active = props.activeAgentId === agent.id;
          const open = props.selectedAgentId === agent.id;
          const modelLabel = shortModelLabel(agent.model);
          const titleParts = [
            agent.purpose || agent.displayName,
            agent.modelDisplayName && agent.model
              ? `LLM: ${agent.modelDisplayName} (${agent.model})${agent.modelFallback ? ' · fallback' : ''}`
              : agent.model
                ? `LLM: ${agent.model}`
                : undefined,
          ].filter(Boolean);
          return (
            <button
              key={agent.id}
              type="button"
              className="agent-chip"
              data-active={active ? 'true' : 'false'}
              data-busy={busy ? 'true' : 'false'}
              data-failed={failed ? 'true' : 'false'}
              data-open={open ? 'true' : 'false'}
              title={titleParts.join('\n')}
              aria-pressed={open}
              onClick={() => {
                props.onSelectAgent(open ? null : agent.id);
              }}
            >
              <span className="agent-chip-dot" aria-hidden />
              <span className="agent-chip-text">
                <span className="agent-chip-name">{agent.displayName}</span>
                {modelLabel ? <span className="agent-chip-model">{modelLabel}</span> : null}
              </span>
            </button>
          );
        })}
      </div>

      {props.selectedAgentId && selectedAgent && (
        <div className="agent-job-panel" role="dialog" aria-label={`${selectedAgent.displayName} activity`}>
          <div className="agent-job-panel-head">
            <strong>{selectedAgent.displayName}</strong>
            <span className="agent-job-status" data-status={statusLabel(selected ?? undefined)}>
              {statusLabel(selected ?? undefined)}
            </span>
            <button
              type="button"
              className="agent-job-close"
              onClick={() => {
                props.onSelectAgent(null);
              }}
            >
              Close
            </button>
          </div>
          {selectedAgent.model ? (
            <p
              className="agent-job-model"
              title={
                selectedAgent.modelDisplayName && selectedAgent.model
                  ? `${selectedAgent.modelDisplayName} (${selectedAgent.model})`
                  : selectedAgent.model
              }
            >
              <span className="agent-job-model-label">LLM</span>
              <span className="agent-job-model-value">
                {shortModelLabel(selectedAgent.model)}
                {selectedAgent.provider ? ` · ${selectedAgent.provider}` : ''}
                {selectedAgent.modelFallback ? ' · fallback' : ''}
              </span>
            </p>
          ) : (
            <p className="agent-job-model muted">
              <span className="agent-job-model-label">LLM</span>
              <span className="agent-job-model-value">loading…</span>
            </p>
          )}
          {selected ? (
            <>
              <p className="agent-job-goal">{truncate(selected.goal, 220)}</p>
              {(selected.status === 'queued' || selected.status === 'running') &&
                props.onCancelJob && (
                  <button
                    type="button"
                    className="agent-job-cancel"
                    disabled={props.cancellingJobId === selected.id}
                    onClick={() => {
                      void props.onCancelJob?.(selected.id);
                    }}
                  >
                    {props.cancellingJobId === selected.id ? 'Cancelling…' : 'Cancel job'}
                  </button>
                )}
              <ul className="agent-job-log">
                {(selected.log ?? []).length === 0 ? (
                  <li className="muted">No activity yet</li>
                ) : (
                  (selected.log ?? []).map((entry, i) => (
                    <li key={`${entry.at}-${String(i)}`} data-kind={entry.kind}>
                      <span className="agent-job-log-kind">{entry.kind}</span>
                      <span className="agent-job-log-msg">{entry.message}</span>
                    </li>
                  ))
                )}
              </ul>
              {selected.summary && (
                <p className="agent-job-summary" data-ok={selected.ok === true ? 'true' : 'false'}>
                  {truncateSummary(selected.summary, 400)}
                </p>
              )}
            </>
          ) : (
            <p className="muted">No recent job for this agent.</p>
          )}
        </div>
      )}
    </aside>
  );
}
