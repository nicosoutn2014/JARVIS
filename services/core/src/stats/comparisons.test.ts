import { describe, expect, it } from 'vitest';
import { StatsStore } from './store.js';
import { buildComparisons } from './comparisons.js';
import { buildConcepts, filterConceptView } from './concepts.js';

describe('buildComparisons', () => {
  it('uses prior_* on the latest snapshot without collectors', () => {
    const store = StatsStore.openMemory();
    store.insertSnapshot({
      ok: true,
      metrics: [
        {
          key: 'bookings.created.day',
          valueNum: 12,
          window: 'day',
          source: 'mongo',
        },
        {
          key: 'bookings.created.prior_day',
          valueNum: 9,
          window: 'prior_day',
          source: 'mongo',
        },
        {
          key: 'bookings.created.month',
          valueNum: 160,
          window: 'month',
          source: 'mongo',
        },
        {
          key: 'bookings.created.prior_month',
          valueNum: 143,
          window: 'prior_month',
          source: 'mongo',
        },
      ],
      insights: [],
    });
    const latest = store.latestSnapshot()!;
    const comparisons = buildComparisons({ metrics: latest.metrics, store });
    const vsDay = comparisons.find((c) => c.key === 'bookings.created.day');
    expect(vsDay?.baseline).toBe(9);
    expect(vsDay?.baselineLabel).toBe('yesterday');
    expect(vsDay?.deltaPct).toBeCloseTo(33.3, 0);
    const vsMonth = comparisons.find((c) => c.key === 'bookings.created.month');
    expect(vsMonth?.baselineLabel).toBe('prior_month');
    expect(vsMonth?.deltaPct).toBeCloseTo(11.9, 0);
    store.close();
  });

  it('falls back to snapshotNearest when prior_* missing', () => {
    const store = StatsStore.openMemory();
    store.insertSnapshot({
      collectedAt: '2026-07-31T12:00:00.000Z',
      ok: true,
      metrics: [
        {
          key: 'bookings.created.day',
          valueNum: 9,
          window: 'day',
          source: 'mongo',
        },
      ],
      insights: [],
    });
    store.insertSnapshot({
      collectedAt: '2026-08-01T12:00:00.000Z',
      ok: true,
      metrics: [
        {
          key: 'bookings.created.day',
          valueNum: 12,
          window: 'day',
          source: 'mongo',
        },
      ],
      insights: [],
    });
    const latest = store.latestSnapshot()!;
    const comparisons = buildComparisons({
      metrics: latest.metrics,
      store,
      now: new Date('2026-08-01T12:00:00.000Z'),
    });
    const vsDay = comparisons.find((c) => c.key === 'bookings.created.day');
    expect(vsDay?.baseline).toBe(9);
    store.close();
  });
});

describe('concepts', () => {
  it('builds headlines and filters concept families', () => {
    const metrics = [
      { key: 'bookings.created.day', valueNum: 12, window: 'day' as const, source: 'mongo' },
      {
        key: 'bookings.created.prior_day',
        valueNum: 9,
        window: 'prior_day' as const,
        source: 'mongo',
      },
      { key: 'bookings.conversion.day', valueNum: 67, window: 'day' as const, source: 'mongo' },
      {
        key: 'bookings.payment_failed.day',
        valueNum: 2,
        window: 'day' as const,
        source: 'mongo',
      },
      { key: 'mail.received.day', valueNum: 3, window: 'day' as const, source: 'imap' },
    ];
    const insights = [
      {
        key: 'mongo.payment_failed',
        severity: 'alert' as const,
        message: '2 failures',
      },
    ];
    const comparisons = buildComparisons({ metrics });
    const concepts = buildConcepts({ metrics, insights, comparisons });
    expect(concepts.some((c) => c.id === 'payments' && c.alert)).toBe(true);
    expect(concepts.some((c) => c.id === 'bookings')).toBe(true);

    const filtered = filterConceptView({
      conceptId: 'bookings',
      metrics,
      insights,
      comparisons,
      concepts,
    });
    expect(filtered.metrics.every((m) => m.key.startsWith('bookings.'))).toBe(true);
    expect(filtered.metrics.some((m) => m.key === 'bookings.conversion.day')).toBe(true);
    expect(filtered.metrics.some((m) => m.key.includes('payment_failed'))).toBe(false);
  });
});

describe('StatsStore.snapshotNearest', () => {
  it('returns at-or-before when available', () => {
    const store = StatsStore.openMemory();
    store.insertSnapshot({
      collectedAt: '2026-07-30T12:00:00.000Z',
      ok: true,
      metrics: [{ key: 'a', valueNum: 1, window: 'day', source: 't' }],
      insights: [],
    });
    store.insertSnapshot({
      collectedAt: '2026-08-01T12:00:00.000Z',
      ok: true,
      metrics: [{ key: 'a', valueNum: 2, window: 'day', source: 't' }],
      insights: [],
    });
    const nearest = store.snapshotNearest('2026-07-31T00:00:00.000Z');
    expect(nearest?.collectedAt).toBe('2026-07-30T12:00:00.000Z');
    store.close();
  });
});
