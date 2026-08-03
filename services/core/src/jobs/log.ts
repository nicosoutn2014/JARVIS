import type { JobLogEntry, JobLogKind, JarvisJob } from '@jarvis/contracts';

export const JOB_LOG_MAX = 40;

export function makeJobLogEntry(kind: JobLogKind, message: string): JobLogEntry {
  return {
    at: new Date().toISOString(),
    kind,
    message: message.trim() || '(empty)',
  };
}

/** Append a log line, dropping oldest entries past the cap. */
export function appendJobLog(job: JarvisJob, entry: JobLogEntry): JobLogEntry[] {
  const next = [...(job.log ?? []), entry];
  if (next.length <= JOB_LOG_MAX) return next;
  return next.slice(next.length - JOB_LOG_MAX);
}
