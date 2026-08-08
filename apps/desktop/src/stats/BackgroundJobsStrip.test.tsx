import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BackgroundJobsStrip } from './BackgroundJobsStrip.js';
import type { BackgroundJob } from '@jarvis/contracts';

const now = Date.parse('2026-08-01T18:00:00.000Z');

describe('BackgroundJobsStrip', () => {
  it('renders idle job with last/next relative times', () => {
    const jobs: BackgroundJob[] = [
      {
        id: 'stats.collect',
        label: 'Stats collectors',
        status: 'idle',
        lastRunAt: '2026-08-01T16:00:00.000Z',
        lastOk: true,
        nextRunAt: '2026-08-01T18:30:00.000Z',
        intervalMs: 7_200_000,
        detail: '12 metrics',
      },
    ];
    const html = renderToStaticMarkup(<BackgroundJobsStrip jobs={jobs} nowMs={now} />);
    expect(html).toContain('bg-jobs');
    expect(html).toContain('Stats collectors');
    expect(html).toContain('last 2h ago');
    expect(html).toContain('next in 30m');
  });

  it('shows running state', () => {
    const jobs: BackgroundJob[] = [
      {
        id: 'stats.collect',
        label: 'Stats collectors',
        status: 'running',
        lastRunAt: null,
        lastOk: null,
        nextRunAt: null,
      },
    ];
    const html = renderToStaticMarkup(<BackgroundJobsStrip jobs={jobs} nowMs={now} />);
    expect(html).toContain('data-status="running"');
    expect(html).toContain('running…');
  });

  it('stays hidden with neither jobs nor context pressure', () => {
    expect(renderToStaticMarkup(<BackgroundJobsStrip jobs={[]} nowMs={now} />)).toBe('');
  });

  // The strip is the meter's home, so an empty job list must not hide it.
  it('renders the context meter with no jobs at all', () => {
    const html = renderToStaticMarkup(
      <BackgroundJobsStrip
        jobs={[]}
        nowMs={now}
        context={{ contextChars: 24_000, budget: 48_000 }}
      />,
    );
    expect(html).toContain('context-meter');
    expect(html).toContain('24.0k / 48.0k ctx');
  });
});
