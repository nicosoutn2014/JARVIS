import { describe, expect, it } from 'vitest';
import { StatsStore } from './store.js';
import { buildStatsCards } from './cards.js';
import { parseEnvFile } from './secrets.js';
import { runStatsCollect } from './collect.js';

describe('StatsStore', () => {
  it('persists snapshots, metrics, and brief cursor', () => {
    const store = StatsStore.openMemory();
    store.insertSnapshot({
      ok: true,
      metrics: [
        {
          key: 'bookings.created.day',
          label: 'Bookings today',
          valueNum: 4,
          window: 'day',
          source: 'mongo',
        },
      ],
      insights: [
        {
          key: 'sentry.new_errors',
          severity: 'alert',
          message: '2 new Sentry issues',
        },
      ],
    });
    expect(store.lastCollectedAt()).toBeTruthy();
    expect(store.latestSnapshot()?.metrics[0]?.valueNum).toBe(4);
    store.markBriefed('2026-08-01T12:00:00.000Z');
    expect(store.lastBriefedAt()).toBe('2026-08-01T12:00:00.000Z');
    store.close();
  });

  it('builds HUD cards from metrics', () => {
    const cards = buildStatsCards({
      metrics: [
        {
          key: 'sentry.errors.new.day',
          valueNum: 3,
          window: 'day',
          source: 'sentry',
        },
        {
          key: 'bookings.created.day',
          valueNum: 2,
          window: 'day',
          source: 'mongo',
        },
      ],
      insights: [
        {
          key: 'sentry.new_errors',
          severity: 'alert',
          message: '3 new issues',
        },
      ],
    });
    expect(cards.some((c) => c.id === 'sentry.errors.new.day')).toBe(true);
    expect(cards.find((c) => c.id === 'sentry.errors.new.day')?.severity).toBe('alert');
  });

  it('seriesTimedForKey returns oldest-first timed points', () => {
    const store = StatsStore.openMemory();
    store.insertSnapshot({
      collectedAt: '2026-01-01T00:00:00.000Z',
      ok: true,
      metrics: [
        {
          key: 'app.downloads.total',
          valueNum: 100,
          window: 'lifetime',
          source: 'stores',
        },
      ],
      insights: [],
    });
    store.insertSnapshot({
      collectedAt: '2026-02-01T00:00:00.000Z',
      ok: true,
      metrics: [
        {
          key: 'app.downloads.total',
          valueNum: 150,
          window: 'lifetime',
          source: 'stores',
        },
      ],
      insights: [],
    });
    const timed = store.seriesTimedForKey('app.downloads.total', 10);
    expect(timed).toHaveLength(2);
    expect(timed[0]!.value).toBe(100);
    expect(timed[1]!.value).toBe(150);
    expect(Date.parse(timed[0]!.at)).toBeLessThan(Date.parse(timed[1]!.at));
    store.close();
  });
});

describe('parseEnvFile', () => {
  it('parses KEY=VALUE and ignores comments', () => {
    const env = parseEnvFile('# hi\nFOO=bar\nBAZ="qux"\n');
    expect(env['FOO']).toBe('bar');
    expect(env['BAZ']).toBe('qux');
  });
});

describe('runStatsCollect', () => {
  it('always produces a heartbeat metric', async () => {
    const store = StatsStore.openMemory();
    const result = await runStatsCollect({
      projectRoot: '/tmp/jarvis-stats-test-root',
      store,
    });
    expect(result.view.metrics.some((m) => m.key === 'stats.heartbeat')).toBe(true);
    store.close();
  });
});
