import { useState, type JSX } from 'react';
import type { BackgroundJob } from '@jarvis/contracts';
import { ContextMeter } from '../activity/ContextMeter.js';

function relativeTime(iso: string | null, nowMs: number): string {
  if (!iso) return 'never';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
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

function nextLabel(iso: string | null, nowMs: number): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const delta = ms - nowMs;
  if (delta <= 0) return 'due';
  const min = Math.ceil(delta / 60_000);
  if (min < 60) return `in ${String(min)}m`;
  const hr = Math.ceil(min / 60);
  return `in ${String(hr)}h`;
}

function statusLine(job: BackgroundJob, nowMs: number): string {
  if (job.status === 'running') return 'running…';
  const last = relativeTime(job.lastRunAt, nowMs);
  if (job.status === 'error') return `failed · ${last}`;
  if (!job.lastRunAt) return 'idle · never run';
  const next = nextLabel(job.nextRunAt, nowMs);
  return next ? `last ${last} · next ${next}` : `last ${last}`;
}

export interface BackgroundJobsStripProps {
  jobs: BackgroundJob[];
  /** Wall clock for relative labels (tests can freeze). */
  nowMs?: number;
  /** Context pressure for the turn in flight, when a turn is running. */
  context?: { contextChars: number; budget: number; promptTokens?: number };
}

export function BackgroundJobsStrip(props: BackgroundJobsStripProps): JSX.Element | null {
  const [openId, setOpenId] = useState<string | null>(null);
  // The strip is also the meter's home, so it must survive an empty job list.
  if (props.jobs.length === 0 && !props.context) return null;
  const nowMs = props.nowMs ?? Date.now();
  const open = props.jobs.find((j) => j.id === openId);

  return (
    <footer className="bg-jobs" aria-label="Background jobs">
      {props.context ? (
        <ContextMeter
          contextChars={props.context.contextChars}
          budget={props.context.budget}
          {...(props.context.promptTokens !== undefined
            ? { promptTokens: props.context.promptTokens }
            : {})}
        />
      ) : null}
      <ul className="bg-jobs-list">
        {props.jobs.map((job) => (
          <li key={job.id}>
            <button
              type="button"
              className="bg-job-chip"
              data-status={job.status}
              data-open={openId === job.id ? '1' : '0'}
              title={job.detail ? `${job.label}: ${job.detail}` : job.label}
              onClick={() => setOpenId((cur) => (cur === job.id ? null : job.id))}
            >
              <span className="bg-job-dot" aria-hidden />
              <span className="bg-job-text">
                <span className="bg-job-name">{job.label}</span>
                <span className="bg-job-meta">{statusLine(job, nowMs)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open ? (
        <div className="bg-job-popover" role="dialog" aria-label={`${open.label} details`}>
          <p className="bg-job-popover-title">{open.label}</p>
          {open.detail ? <p className="bg-job-popover-detail">{open.detail}</p> : null}
          {open.highlights && open.highlights.length > 0 ? (
            <ul className="bg-job-popover-list">
              {open.highlights.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            <p className="bg-job-popover-empty">No Spec FIX lines yet this session.</p>
          )}
        </div>
      ) : null}
    </footer>
  );
}
