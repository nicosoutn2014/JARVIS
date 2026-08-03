import { describe, expect, it } from 'vitest';
import { deriveDownloadDeltas, withDownloadDeltas } from './download-deltas.js';
import { StatsStore } from './store.js';
import { buildComparisons } from './comparisons.js';

describe('deriveDownloadDeltas', () => {
  it('computes week/month deltas and comparison pairs from history', () => {
    const store = StatsStore.openMemory();
    const now = new Date('2026-08-01T12:00:00.000Z');
    store.insertSnapshot({
      collectedAt: '2026-07-01T12:00:00.000Z',
      ok: true,
      metrics: [
        {
          key: 'app.downloads.total',
          valueNum: 2000,
          window: 'lifetime',
          source: 'stores',
        },
      ],
      insights: [],
    });
    store.insertSnapshot({
      collectedAt: '2026-07-18T12:00:00.000Z',
      ok: true,
      metrics: [
        {
          key: 'app.downloads.total',
          valueNum: 2100,
          window: 'lifetime',
          source: 'stores',
        },
      ],
      insights: [],
    });
    store.insertSnapshot({
      collectedAt: '2026-07-25T12:00:00.000Z',
      ok: true,
      metrics: [
        {
          key: 'app.downloads.total',
          valueNum: 2200,
          window: 'lifetime',
          source: 'stores',
        },
      ],
      insights: [],
    });
    store.insertSnapshot({
      collectedAt: now.toISOString(),
      ok: true,
      metrics: [
        {
          key: 'app.downloads.total',
          valueNum: 2261,
          window: 'lifetime',
          source: 'stores',
        },
      ],
      insights: [],
    });

    const derived = deriveDownloadDeltas({
      store,
      currentTotal: 2261,
      now,
    });
    expect(derived.find((m) => m.key === 'app.downloads.delta.week')?.valueNum).toBe(61);
    expect(derived.find((m) => m.key === 'app.downloads.delta.prior_week')?.valueNum).toBe(
      100,
    );
    expect(derived.find((m) => m.key === 'app.downloads.delta.month')?.valueNum).toBe(261);

    const metrics = withDownloadDeltas(
      [
        {
          key: 'app.downloads.total',
          valueNum: 2261,
          window: 'lifetime',
          source: 'stores',
        },
      ],
      store,
      now,
    );
    const cmps = buildComparisons({ metrics, store, now });
    expect(cmps.some((c) => c.key === 'app.downloads.delta.week')).toBe(true);
    store.close();
  });
});
