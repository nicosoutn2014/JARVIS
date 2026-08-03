import type { JSX } from 'react';
import type { JarvisJob } from '@jarvis/contracts';
import { FALLBACK_AGENTS, type AgentInfo } from './AgentRoster.js';

function latestJobForAgent(jobs: JarvisJob[], agentId: string): JarvisJob | undefined {
  return jobs.find((j) => j.agentId === agentId);
}

function isBusy(job: JarvisJob | undefined): boolean {
  return job?.status === 'queued' || job?.status === 'running';
}

/** Relative time for last activity (updatedAt). */
export function formatJobWhen(iso: string | undefined, nowMs = Date.now()): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const delta = Math.max(0, nowMs - ms);
  const sec = Math.floor(delta / 1000);
  if (sec < 45) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${String(min)}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 48) return `${String(hr)}h ago`;
  const days = Math.floor(hr / 24);
  return `${String(days)}d ago`;
}

export function jobStripStatus(
  job: JarvisJob | undefined,
  nowMs = Date.now(),
): { label: string; kind: 'idle' | 'busy' | 'done' | 'failed' } {
  if (!job) return { label: 'idle', kind: 'idle' };
  if (job.status === 'queued') return { label: 'queued', kind: 'busy' };
  if (job.status === 'running') return { label: 'running', kind: 'busy' };
  const when = formatJobWhen(job.updatedAt, nowMs);
  if (job.status === 'done') {
    return { label: when ? `done · ${when}` : 'done', kind: 'done' };
  }
  if (job.status === 'failed') {
    return { label: when ? `failed · ${when}` : 'failed', kind: 'failed' };
  }
  if (job.status === 'cancelled') {
    return { label: when ? `cancelled · ${when}` : 'cancelled', kind: 'failed' };
  }
  return { label: job.status, kind: 'idle' };
}

export interface JobsStripProps {
  agents: AgentInfo[];
  jobs: JarvisJob[];
  selectedAgentId?: string | null;
  onSelectAgent?: (agentId: string | null) => void;
  /** Hide orchestrator chip — only specialist job agents. */
  excludeAgentIds?: readonly string[];
}

export function JobsStrip(props: JobsStripProps): JSX.Element {
  const exclude = new Set(props.excludeAgentIds ?? ['jarvis']);
  const list = (props.agents.length > 0 ? props.agents : FALLBACK_AGENTS).filter(
    (a) => !exclude.has(a.id),
  );
  const nowMs = Date.now();

  return (
    <footer className="jobs-strip" aria-label="Specialist jobs">
      <div className="jobs-strip-inner">
        {list.map((agent) => {
          const job = latestJobForAgent(props.jobs, agent.id);
          const status = jobStripStatus(job, nowMs);
          const open = props.selectedAgentId === agent.id;
          const title = job
            ? `${agent.displayName}: ${job.status}${job.goal ? ` — ${job.goal}` : ''}`
            : `${agent.displayName}: no recent job`;
          return (
            <button
              key={agent.id}
              type="button"
              className="jobs-strip-chip"
              data-kind={status.kind}
              data-open={open ? 'true' : 'false'}
              title={title}
              aria-pressed={open}
              onClick={() => {
                if (!props.onSelectAgent) return;
                props.onSelectAgent(open ? null : agent.id);
              }}
            >
              <span className="jobs-strip-dot" aria-hidden />
              <span className="jobs-strip-name">{agent.displayName}</span>
              <span className="jobs-strip-status">{status.label}</span>
            </button>
          );
        })}
      </div>
    </footer>
  );
}
