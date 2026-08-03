import { MongoClient, type Db } from 'mongodb';
import type { StatsInsight, StatsMetric, StatsMetricWindow } from '@jarvis/contracts';
import type { CollectorContext, CollectorResult } from './types.js';
import { secretPresent } from '../secrets.js';
import {
  BOARD_WINDOWS,
  WEEKDAY_LABELS,
  boardTimezone,
  buildWeekDayValues,
  calendarWindowRange,
  type BoardWindow,
} from './mongo-windows.js';

/** Optional inject for tests. */
export type MongoConnect = (uri: string) => Promise<{
  db: (name?: string) => Db;
  close: () => Promise<void>;
}>;

async function defaultConnect(uri: string): Promise<{
  db: (name?: string) => Db;
  close: () => Promise<void>;
}> {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 10_000,
    connectTimeoutMS: 10_000,
  });
  await client.connect();
  return {
    db: (name?: string) => client.db(name),
    close: () => client.close(),
  };
}

function inRange(field: string, start: Date, end: Date): Record<string, unknown> {
  return { [field]: { $gte: start, $lt: end } };
}

async function countCreated(db: Db, start: Date, end: Date): Promise<number> {
  return db.collection('bookings').countDocuments(inRange('createdAt', start, end));
}

/** Per-day created counts keyed by board-TZ `YYYY-MM-DD`. */
async function countCreatedByDay(
  db: Db,
  start: Date,
  end: Date,
  timeZone: string,
): Promise<Map<string, number>> {
  const rows = await db
    .collection('bookings')
    .aggregate<{ _id: string; count: number }>([
      { $match: inRange('createdAt', start, end) },
      {
        $group: {
          _id: {
            $dateToString: {
              format: '%Y-%m-%d',
              date: '$createdAt',
              timezone: timeZone,
            },
          },
          count: { $sum: 1 },
        },
      },
    ])
    .toArray();
  const map = new Map<string, number>();
  for (const row of rows) {
    if (typeof row._id === 'string' && typeof row.count === 'number') {
      map.set(row._id, row.count);
    }
  }
  return map;
}

async function countCompleted(db: Db, start: Date, end: Date): Promise<number> {
  const rows = await db
    .collection('bookings')
    .aggregate<{ count: number }>([
      {
        $match: {
          status: 'Completed',
          $or: [
            { serviceCompletedAt: { $gte: start, $lt: end } },
            {
              serviceCompletedAt: null,
              capturedAt: { $gte: start, $lt: end },
            },
            {
              serviceCompletedAt: null,
              capturedAt: null,
              updatedAt: { $gte: start, $lt: end },
            },
          ],
        },
      },
      { $count: 'count' },
    ])
    .toArray();
  return rows[0]?.count ?? 0;
}

async function sumRevenue(db: Db, start: Date, end: Date): Promise<number> {
  const rows = await db
    .collection('bookings')
    .aggregate<{ total: number }>([
      {
        $match: {
          $or: [
            { paymentState: 'captured', capturedAt: { $gte: start, $lt: end } },
            { status: 'Completed', capturedAt: { $gte: start, $lt: end } },
            {
              status: 'Completed',
              capturedAt: null,
              serviceCompletedAt: { $gte: start, $lt: end },
            },
          ],
        },
      },
      {
        $group: {
          _id: null,
          total: {
            $sum: {
              $ifNull: ['$capturedAmount', { $ifNull: ['$authorizedAmount', 0] }],
            },
          },
        },
      },
    ])
    .toArray();
  const n = rows[0]?.total ?? 0;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

async function countRevenueRows(db: Db, start: Date, end: Date): Promise<number> {
  const rows = await db
    .collection('bookings')
    .aggregate<{ n: number }>([
      {
        $match: {
          $or: [
            { paymentState: 'captured', capturedAt: { $gte: start, $lt: end } },
            { status: 'Completed', capturedAt: { $gte: start, $lt: end } },
            {
              status: 'Completed',
              capturedAt: null,
              serviceCompletedAt: { $gte: start, $lt: end },
            },
          ],
        },
      },
      { $count: 'n' },
    ])
    .toArray();
  return rows[0]?.n ?? 0;
}

async function countPaymentFailed(db: Db, start: Date, end: Date): Promise<number> {
  return db.collection('bookings').countDocuments({
    $or: [
      { status: 'Payment Failed', updatedAt: { $gte: start, $lt: end } },
      { 'lastPaymentError.at': { $gte: start, $lt: end } },
    ],
  });
}

async function countCancelled(db: Db, start: Date, end: Date): Promise<number> {
  return db.collection('bookings').countDocuments({
    status: { $in: ['Cancelled', 'Canceled'] },
    updatedAt: { $gte: start, $lt: end },
  });
}

function windowLabel(w: BoardWindow): string {
  switch (w) {
    case 'day':
      return 'today';
    case 'prior_day':
      return 'yesterday';
    case 'week':
      return 'this week';
    case 'prior_week':
      return 'prior week';
    case 'month':
      return 'this month';
    case 'prior_month':
      return 'prior month';
  }
}

/**
 * Bookings / revenue via Mongo when CLICKNCHEF_MONGO_URI (or sources.mongo.env) is set.
 * Collection: `bookings` (clicknchef chefBooking model).
 */
export async function collectMongo(
  ctx: CollectorContext,
  connect: MongoConnect = defaultConnect,
): Promise<CollectorResult> {
  const src = ctx.config.sources['mongo'];
  const envKey = src && typeof src.env === 'string' ? src.env : 'CLICKNCHEF_MONGO_URI';
  if (!secretPresent(ctx.secrets, envKey)) {
    return {
      source: 'mongo',
      ok: false,
      error: `missing_secret:${envKey}`,
      metrics: [],
      insights: [
        {
          key: 'mongo.unconfigured',
          severity: 'warn',
          message: `Mongo stats skipped — set ${envKey} in Jarvis secrets env.`,
        },
      ],
    };
  }

  const uri = ctx.secrets[envKey]!;
  const dbName = src && typeof src.db === 'string' && src.db ? src.db : undefined;
  const tz = boardTimezone(ctx.config.timezone);
  const now = new Date();

  let client: Awaited<ReturnType<MongoConnect>> | undefined;

  try {
    if (ctx.signal.aborted) throw new Error('cancelled');
    client = await connect(uri);
    const db = dbName ? client.db(dbName) : client.db();

    const metrics: StatsMetric[] = [];
    const insights: StatsInsight[] = [];

    for (const window of BOARD_WINDOWS) {
      if (ctx.signal.aborted) throw new Error('cancelled');
      const { start, end } = calendarWindowRange(window, now, tz);
      const [created, completed, revenue, revenueRows, paymentFailed, cancelled] =
        await Promise.all([
          countCreated(db, start, end),
          countCompleted(db, start, end),
          sumRevenue(db, start, end),
          countRevenueRows(db, start, end),
          countPaymentFailed(db, start, end),
          countCancelled(db, start, end),
        ]);

      const w = window as StatsMetricWindow;
      const label = windowLabel(window);

      metrics.push(
        {
          key: `bookings.created.${window}`,
          label: `Bookings created (${label})`,
          valueNum: created,
          window: w,
          source: 'mongo',
        },
        {
          key: `bookings.completed.${window}`,
          label: `Bookings completed (${label})`,
          valueNum: completed,
          window: w,
          source: 'mongo',
        },
        {
          key: `bookings.cancelled.${window}`,
          label: `Bookings cancelled (${label})`,
          valueNum: cancelled,
          window: w,
          source: 'mongo',
        },
        {
          key: `bookings.payment_failed.${window}`,
          label: `Failed payments (${label})`,
          valueNum: paymentFailed,
          window: w,
          source: 'mongo',
        },
        {
          key: `revenue.bookings.${window}`,
          label: `Booking revenue (${label})`,
          valueNum: Math.round(revenue),
          unit: 'ARS',
          window: w,
          source: 'mongo',
        },
      );

      if (window === 'day' || window === 'week' || window === 'month') {
        if (created > 0) {
          metrics.push({
            key: `bookings.conversion.${window}`,
            label: `Booking conversion (${label})`,
            valueNum: Math.round((completed / created) * 1000) / 10,
            unit: '%',
            window: w,
            source: 'mongo',
          });
        }
        if (revenueRows > 0) {
          metrics.push({
            key: `revenue.aov.${window}`,
            label: `Avg ticket (${label})`,
            valueNum: Math.round(revenue / revenueRows),
            unit: 'ARS',
            window: w,
            source: 'mongo',
          });
        }
      }

      if (window === 'week') {
        const byDay = await countCreatedByDay(db, start, end, tz);
        const values = buildWeekDayValues(byDay, start, tz);
        const sum = values.reduce((a, b) => a + b, 0);
        metrics.push({
          key: 'bookings.created.week_days',
          label: 'Bookings created (days this week)',
          valueNum: sum,
          valueJson: {
            labels: [...WEEKDAY_LABELS],
            values,
          },
          window: 'week',
          source: 'mongo',
        });
      }
    }

    const dayFailed =
      metrics.find((m) => m.key === 'bookings.payment_failed.day')?.valueNum ?? 0;
    if (dayFailed > 0) {
      insights.push({
        key: 'mongo.payment_failed',
        severity: 'alert',
        message: `${String(dayFailed)} booking payment failure(s) today.`,
      });
    }

    const dayCreated = metrics.find((m) => m.key === 'bookings.created.day')?.valueNum ?? 0;
    const priorDay = metrics.find((m) => m.key === 'bookings.created.prior_day')?.valueNum;
    if (dayCreated === 0) {
      insights.push({
        key: 'mongo.quiet_day',
        severity: 'ok',
        message: 'No bookings created today.',
      });
    } else if (dayCreated >= 5) {
      insights.push({
        key: 'mongo.busy_day',
        severity: 'ok',
        message: `${String(dayCreated)} bookings created today.`,
      });
    }
    if (
      typeof priorDay === 'number' &&
      priorDay > 0 &&
      typeof dayCreated === 'number' &&
      Math.abs((dayCreated - priorDay) / priorDay) >= 0.2
    ) {
      const pct = Math.round(((dayCreated - priorDay) / priorDay) * 100);
      insights.push({
        key: 'mongo.bookings_vs_yesterday',
        severity: pct < 0 ? 'warn' : 'ok',
        message: `Bookings today ${pct >= 0 ? 'up' : 'down'} ${String(Math.abs(pct))}% vs yesterday.`,
      });
    }

    return {
      source: 'mongo',
      ok: true,
      metrics,
      insights,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'mongo_failed';
    return {
      source: 'mongo',
      ok: false,
      error: message,
      metrics: [],
      insights: [
        {
          key: 'mongo.error',
          severity: 'warn',
          message: `Mongo collect failed: ${message}`,
        },
      ],
    };
  } finally {
    await client?.close().catch(() => undefined);
  }
}
