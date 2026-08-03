import { describe, expect, it } from 'vitest';
import { buildStatsCards } from './cards.js';
import type { StatsMetric } from '@jarvis/contracts';

const baseMetrics: StatsMetric[] = [
  {
    key: 'app.downloads.total',
    valueNum: 0,
    window: 'lifetime',
    source: 'stores',
  },
  {
    key: 'app.reviews.new',
    valueNum: 0,
    window: 'week',
    source: 'stores',
  },
  {
    key: 'bookings.created.day',
    valueNum: 0,
    window: 'day',
    source: 'mongo',
  },
  {
    key: 'bookings.created.week',
    valueNum: 3,
    window: 'week',
    source: 'mongo',
  },
  {
    key: 'bookings.completed.day',
    valueNum: 0,
    window: 'day',
    source: 'mongo',
  },
  {
    key: 'revenue.bookings.day',
    valueNum: 0,
    unit: 'ARS',
    window: 'day',
    source: 'mongo',
  },
  {
    key: 'sentry.errors.new.day',
    valueNum: 5,
    window: 'day',
    source: 'sentry',
  },
  {
    key: 'sentry.errors.new',
    valueNum: 5,
    window: 'day',
    source: 'sentry',
  },
  {
    key: 'mail.received.day',
    valueNum: 12,
    window: 'day',
    source: 'imap',
  },
  {
    key: 'bookings.payment_failed.day',
    valueNum: 0,
    window: 'day',
    source: 'mongo',
  },
];

describe('buildStatsCards', () => {
  it('keeps a short high-signal HUD and hides stub zeros', () => {
    const cards = buildStatsCards({
      metrics: baseMetrics,
      insights: [
        {
          key: 'sentry.new_errors',
          severity: 'alert',
          message: '5 new unresolved Sentry issues today.',
        },
        {
          key: 'imap.new_mail',
          severity: 'ok',
          message: '12 emails',
          data: { topics: ['bookings:8', 'other:1'] },
        },
        {
          key: 'stores.downloads_pending',
          severity: 'ok',
          message: 'Lifetime downloads still pending',
        },
      ],
    });

    expect(cards.length).toBeLessThanOrEqual(5);
    expect(cards.some((c) => c.id === 'app.downloads.total')).toBe(false);
    expect(cards.some((c) => c.id === 'app.reviews.new')).toBe(false);
    expect(cards.some((c) => c.id === 'bookings.completed.day')).toBe(false);
    expect(cards.some((c) => c.id === 'mail.topics')).toBe(false);
    expect(cards.map((c) => c.id)).toContain('sentry.errors.new.day');
    expect(cards.map((c) => c.id)).toContain('mail.received.day');
    expect(cards.map((c) => c.id)).toContain('bookings.created.week');
    expect(cards.find((c) => c.id === 'sentry.errors.new.day')?.severity).toBe('alert');
    expect(cards.every((c) => c.subtitle !== 'since last brief')).toBe(true);
  });

  it('prefers bookings day over week when day > 0', () => {
    const cards = buildStatsCards({
      metrics: [
        { key: 'bookings.created.day', valueNum: 2, window: 'day', source: 'mongo' },
        { key: 'bookings.created.week', valueNum: 9, window: 'week', source: 'mongo' },
      ],
      insights: [],
      comparisons: [
        {
          key: 'bookings.created.day',
          current: 2,
          baseline: 1,
          baselineLabel: 'yesterday',
          delta: 1,
          deltaPct: 100,
        },
      ],
    });
    expect(cards.some((c) => c.id === 'bookings.created.day')).toBe(true);
    expect(cards.some((c) => c.id === 'bookings.created.week')).toBe(false);
    expect(cards.find((c) => c.id === 'bookings.created.day')?.subtitle).toContain('100%');
  });

  it('still shows mail.day after a brief (no since_brief wipe)', () => {
    const cards = buildStatsCards({
      metrics: [
        { key: 'mail.received.day', valueNum: 3, window: 'day', source: 'imap' },
        { key: 'bookings.created.day', valueNum: 1, window: 'day', source: 'mongo' },
      ],
      insights: [],
    });
    expect(cards.map((c) => c.id)).toContain('mail.received.day');
  });

  it('attaches L–D chart and prefers week when week_days present', () => {
    const cards = buildStatsCards({
      metrics: [
        { key: 'bookings.created.day', valueNum: 2, window: 'day', source: 'mongo' },
        { key: 'bookings.created.week', valueNum: 9, window: 'week', source: 'mongo' },
        {
          key: 'bookings.created.week_days',
          valueNum: 9,
          window: 'week',
          source: 'mongo',
          valueJson: {
            labels: ['L', 'M', 'X', 'J', 'V', 'S', 'D'],
            values: [1, 2, 1, 1, 2, 1, 1],
          },
        },
      ],
      insights: [],
    });
    const week = cards.find((c) => c.id === 'bookings.created.week');
    expect(week).toBeTruthy();
    expect(week?.chart?.labels).toEqual(['L', 'M', 'X', 'J', 'V', 'S', 'D']);
    expect(week?.density).toBe('chart');
    expect(week?.kind).toBe('bars');
    expect(cards.some((c) => c.id === 'bookings.created.day')).toBe(false);
  });

  it('falls back to prior_month revenue when current windows are zero', () => {
    const cards = buildStatsCards({
      metrics: [
        { key: 'revenue.bookings.day', valueNum: 0, unit: 'ARS', window: 'day', source: 'mongo' },
        { key: 'revenue.bookings.week', valueNum: 0, unit: 'ARS', window: 'week', source: 'mongo' },
        { key: 'revenue.bookings.month', valueNum: 0, unit: 'ARS', window: 'month', source: 'mongo' },
        {
          key: 'revenue.bookings.prior_month',
          valueNum: 80_000,
          unit: 'ARS',
          window: 'prior_month',
          source: 'mongo',
        },
      ],
      insights: [],
    });
    const rev = cards.find((c) => c.id === 'revenue.bookings.prior_month');
    expect(rev).toBeTruthy();
    expect(rev?.title).toBe('Revenue prior month');
    expect(rev?.value).toBe(80_000);
  });

  it('prefers downloads week delta with versus when available', () => {
    const cards = buildStatsCards({
      metrics: [
        { key: 'app.downloads.total', valueNum: 2261, window: 'lifetime', source: 'stores' },
        { key: 'app.downloads.delta.week', valueNum: 12, window: 'week', source: 'stores' },
      ],
      insights: [],
      comparisons: [
        {
          key: 'app.downloads.delta.week',
          current: 12,
          baseline: 8,
          baselineLabel: 'prior_week',
          delta: 4,
          deltaPct: 50,
        },
      ],
    });
    const dl = cards.find((c) => c.id === 'app.downloads.delta.week');
    expect(dl).toBeTruthy();
    expect(dl?.subtitle).toContain('50%');
    expect(cards.some((c) => c.id === 'app.downloads.total')).toBe(false);
  });
});
