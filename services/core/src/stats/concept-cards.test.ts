import { describe, expect, it } from 'vitest';
import { buildConceptCards, conceptFocusCardId } from './concept-cards.js';
import type { StatsMetric } from '@jarvis/contracts';

const metrics: StatsMetric[] = [
  { key: 'bookings.created.week', valueNum: 9, window: 'week', source: 'mongo' },
  { key: 'bookings.created.day', valueNum: 2, window: 'day', source: 'mongo' },
  { key: 'bookings.completed.week', valueNum: 4, window: 'week', source: 'mongo' },
  { key: 'bookings.cancelled.week', valueNum: 1, window: 'week', source: 'mongo' },
  { key: 'bookings.payment_failed.week', valueNum: 1, window: 'week', source: 'mongo' },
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
  { key: 'revenue.bookings.day', valueNum: 0, unit: 'ARS', window: 'day', source: 'mongo' },
  { key: 'revenue.bookings.month', valueNum: 0, unit: 'ARS', window: 'month', source: 'mongo' },
  {
    key: 'revenue.bookings.prior_month',
    valueNum: 120_000,
    unit: 'ARS',
    window: 'prior_month',
    source: 'mongo',
  },
  { key: 'revenue.aov.month', valueNum: 40_000, unit: 'ARS', window: 'month', source: 'mongo' },
];

describe('buildConceptCards', () => {
  it('includes bookings by status for concept pack', () => {
    const cards = buildConceptCards({ conceptId: 'bookings', metrics });
    const ids = cards.map((c) => c.id);
    expect(ids).toContain('bookings.created.week');
    expect(ids).toContain('bookings.completed.week');
    expect(ids).toContain('bookings.cancelled.week');
    expect(ids).not.toContain('bookings.created.day');
    expect(cards.find((c) => c.id === 'bookings.created.week')?.chart?.labels).toEqual([
      'L',
      'M',
      'X',
      'J',
      'V',
      'S',
      'D',
    ]);
    expect(conceptFocusCardId('bookings', cards)).toBe('bookings.created.week');
  });

  it('prefers prior_month revenue when current windows are zero', () => {
    const cards = buildConceptCards({ conceptId: 'revenue', metrics });
    expect(cards.some((c) => c.id === 'revenue.bookings.prior_month')).toBe(true);
    expect(cards.some((c) => c.id === 'revenue.bookings.day')).toBe(false);
  });
});
