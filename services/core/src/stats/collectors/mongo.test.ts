import { describe, expect, it, vi } from 'vitest';
import { collectMongo, type MongoConnect } from './mongo.js';
import {
  WEEKDAY_LABELS,
  buildWeekDayValues,
  calendarWindowRange,
  getZonedParts,
  rollingWindowStart,
  parseSinceBrief,
  wallTimeToUtc,
} from './mongo-windows.js';
import type { CollectorContext } from './types.js';

describe('mongo-windows', () => {
  it('computes rolling starts (legacy)', () => {
    const now = new Date('2026-08-01T15:00:00.000Z');
    expect(rollingWindowStart('day', now).toISOString()).toBe('2026-07-31T15:00:00.000Z');
    expect(rollingWindowStart('week', now).toISOString()).toBe('2026-07-25T15:00:00.000Z');
    expect(parseSinceBrief('2026-07-20T00:00:00.000Z').toISOString()).toBe(
      '2026-07-20T00:00:00.000Z',
    );
  });

  it('computes calendar day / prior_day in Buenos Aires', () => {
    // 2026-08-01 15:00 UTC = 12:00 in America/Argentina/Buenos_Aires (UTC-3)
    const now = new Date('2026-08-01T15:00:00.000Z');
    const tz = 'America/Argentina/Buenos_Aires';
    const day = calendarWindowRange('day', now, tz);
    const prior = calendarWindowRange('prior_day', now, tz);
    expect(getZonedParts(day.start, tz)).toMatchObject({
      year: 2026,
      month: 8,
      day: 1,
      hour: 0,
    });
    expect(prior.end.getTime()).toBe(day.start.getTime());
    const priorParts = getZonedParts(prior.start, tz);
    expect(priorParts).toMatchObject({ year: 2026, month: 7, day: 31, hour: 0 });
  });

  it('computes prior_week and prior_month ranges', () => {
    const now = new Date('2026-08-01T15:00:00.000Z');
    const tz = 'America/Argentina/Buenos_Aires';
    const week = calendarWindowRange('week', now, tz);
    const priorWeek = calendarWindowRange('prior_week', now, tz);
    expect(priorWeek.end.getTime()).toBe(week.start.getTime());
    const month = calendarWindowRange('month', now, tz);
    const priorMonth = calendarWindowRange('prior_month', now, tz);
    expect(priorMonth.end.getTime()).toBe(month.start.getTime());
    const monthStartParts = getZonedParts(month.start, tz);
    expect(monthStartParts).toMatchObject({ year: 2026, month: 8, day: 1, hour: 0 });
  });

  it('round-trips wallTimeToUtc for BA midnight', () => {
    const utc = wallTimeToUtc(
      { year: 2026, month: 8, day: 1, hour: 0, minute: 0, second: 0 },
      'America/Argentina/Buenos_Aires',
    );
    expect(utc.toISOString()).toBe('2026-08-01T03:00:00.000Z');
  });

  it('buildWeekDayValues fills L–D with sum matching day map', () => {
    const tz = 'America/Argentina/Buenos_Aires';
    const now = new Date('2026-08-01T15:00:00.000Z'); // Sat in BA
    const week = calendarWindowRange('week', now, tz);
    const values = buildWeekDayValues(
      {
        '2026-07-27': 2, // Mon
        '2026-07-28': 1,
        '2026-08-01': 4, // Sat
      },
      week.start,
      tz,
    );
    expect(values).toHaveLength(7);
    expect(WEEKDAY_LABELS).toHaveLength(7);
    expect(values.reduce((a, b) => a + b, 0)).toBe(7);
    expect(values[0]).toBe(2);
    expect(values[5]).toBe(4);
  });
});

function ctx(secrets: Record<string, string> = {}): CollectorContext {
  return {
    projectRoot: '/tmp/p',
    config: {
      profile: 'clicknchef',
      timezone: 'America/Argentina/Buenos_Aires',
      metrics: [],
      sources: { mongo: { env: 'CLICKNCHEF_MONGO_URI', db: 'clicknchef' } },
    },
    secrets,
    sinceBriefAt: '2026-07-01T00:00:00.000Z',
    signal: new AbortController().signal,
  };
}

describe('collectMongo', () => {
  it('soft-fails without URI', async () => {
    const result = await collectMongo(ctx());
    expect(result.ok).toBe(false);
    expect(result.error).toContain('missing_secret');
  });

  it('aggregates created / completed / revenue / payment_failed across board windows', async () => {
    const countDocuments = vi.fn(async () => 4);
    const toArray = vi.fn(async () => [{ count: 2, total: 1500, n: 2 }]);
    const aggregate = vi.fn(() => ({ toArray }));
    const collection = vi.fn(() => ({ countDocuments, aggregate }));
    const close = vi.fn(async () => undefined);
    const connect: MongoConnect = async () => ({
      db: () => ({ collection }) as never,
      close,
    });

    const result = await collectMongo(
      ctx({ CLICKNCHEF_MONGO_URI: 'mongodb://localhost/clicknchef' }),
      connect,
    );

    expect(result.ok).toBe(true);
    expect(result.metrics.find((m) => m.key === 'bookings.created.day')?.valueNum).toBe(4);
    expect(result.metrics.find((m) => m.key === 'bookings.created.prior_day')?.valueNum).toBe(4);
    expect(result.metrics.find((m) => m.key === 'bookings.created.prior_month')?.valueNum).toBe(4);
    expect(result.metrics.find((m) => m.key === 'bookings.payment_failed.day')?.valueNum).toBe(4);
    expect(result.metrics.find((m) => m.key === 'bookings.cancelled.day')?.valueNum).toBe(4);
    expect(result.metrics.find((m) => m.key === 'bookings.conversion.day')?.valueNum).toBe(50);
    const weekDays = result.metrics.find((m) => m.key === 'bookings.created.week_days');
    expect(weekDays).toBeTruthy();
    const chart = weekDays?.valueJson as { labels: string[]; values: number[] };
    expect(chart.labels).toEqual([...WEEKDAY_LABELS]);
    expect(chart.values).toHaveLength(7);
    expect(chart.values.reduce((a, b) => a + b, 0)).toBe(weekDays?.valueNum);
    expect(result.metrics.some((m) => m.key.includes('since_brief'))).toBe(false);
    expect(close).toHaveBeenCalled();
  });

  it('returns warn insight on connection failure', async () => {
    const connect: MongoConnect = async () => {
      throw new Error('server selection timeout');
    };
    const result = await collectMongo(
      ctx({ CLICKNCHEF_MONGO_URI: 'mongodb://localhost/clicknchef' }),
      connect,
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain('server selection timeout');
  });
});
