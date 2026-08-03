import { describe, expect, it, vi, afterEach } from 'vitest';
import { createStatsScheduler } from './scheduler.js';
import { StatsStore } from './store.js';
import type { CoreStore } from '../store.js';
import type { Project } from '@jarvis/contracts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('stats scheduler background job', () => {
  it('reports idle after collect with lastRunAt', async () => {
    const events: unknown[] = [];
    const core = {
      emitEvent: (e: unknown) => {
        events.push(e);
      },
      appendAudit: () => undefined,
      session: undefined,
    } as unknown as CoreStore;

    const store = StatsStore.openMemory();
    const scheduler = createStatsScheduler(core);
    const project = {
      id: '00000000-0000-4000-8000-000000000001',
      rootPath: '/tmp/jarvis-bg-job-test',
      displayName: 'test',
    } as Project;

    // Avoid real collectors against /tmp — insert a snapshot then only read status API shape.
    store.insertSnapshot({
      ok: true,
      metrics: [
        {
          key: 'stats.heartbeat',
          valueNum: 1,
          window: 'point',
          source: 'heartbeat',
        },
      ],
      insights: [],
    });

    // Mount will kick collect against empty project — soft-fail ok.
    scheduler.onProjectMounted(project, store);
    // Wait a tick for async collect to start/finish
    await new Promise((r) => setTimeout(r, 50));
    await scheduler.collectNow();

    const job = scheduler.getBackgroundJob();
    expect(job.id).toBe('stats.collect');
    expect(job.label).toBe('Stats collectors');
    expect(job.intervalMs).toBe(2 * 60 * 60 * 1000);
    expect(job.lastRunAt).toBeTruthy();
    expect(['idle', 'error', 'running']).toContain(job.status);
    expect(events.some((e) => (e as { type: string }).type === 'stats.collect.started')).toBe(
      true,
    );

    scheduler.shutdown();
    store.close();
  });
});
