import type { StatsMetric } from '@jarvis/contracts';
import type { StatsStore } from './store.js';

function totalOnSnapshot(
  store: StatsStore,
  iso: string,
  latestId: string | undefined,
): number | undefined {
  const snap = store.snapshotNearest(iso);
  if (!snap || snap.id === latestId) return undefined;
  const m = snap.metrics.find((x) => x.key === 'app.downloads.total');
  return typeof m?.valueNum === 'number' ? m.valueNum : undefined;
}

/**
 * Derive week/month download deltas from lifetime total history in SQLite.
 * Not persisted — recomputed on each view enrich.
 */
export function deriveDownloadDeltas(options: {
  store: StatsStore;
  currentTotal: number;
  now?: Date;
}): StatsMetric[] {
  const now = options.now ?? new Date();
  const latestId = options.store.latestSnapshot()?.id;
  const out: StatsMetric[] = [];

  const atWeek = totalOnSnapshot(
    options.store,
    new Date(now.getTime() - 7 * 86_400_000).toISOString(),
    latestId,
  );
  const atTwoWeeks = totalOnSnapshot(
    options.store,
    new Date(now.getTime() - 14 * 86_400_000).toISOString(),
    latestId,
  );
  const atMonth = totalOnSnapshot(
    options.store,
    new Date(now.getTime() - 30 * 86_400_000).toISOString(),
    latestId,
  );
  const atTwoMonths = totalOnSnapshot(
    options.store,
    new Date(now.getTime() - 60 * 86_400_000).toISOString(),
    latestId,
  );

  if (atWeek !== undefined) {
    out.push({
      key: 'app.downloads.delta.week',
      label: 'New downloads (this week)',
      valueNum: Math.max(0, options.currentTotal - atWeek),
      window: 'week',
      source: 'stores',
    });
  }
  if (atWeek !== undefined && atTwoWeeks !== undefined) {
    out.push({
      key: 'app.downloads.delta.prior_week',
      label: 'New downloads (prior week)',
      valueNum: Math.max(0, atWeek - atTwoWeeks),
      window: 'prior_week',
      source: 'stores',
    });
  }
  if (atMonth !== undefined) {
    out.push({
      key: 'app.downloads.delta.month',
      label: 'New downloads (this month)',
      valueNum: Math.max(0, options.currentTotal - atMonth),
      window: 'month',
      source: 'stores',
    });
  }
  if (atMonth !== undefined && atTwoMonths !== undefined) {
    out.push({
      key: 'app.downloads.delta.prior_month',
      label: 'New downloads (prior month)',
      valueNum: Math.max(0, atMonth - atTwoMonths),
      window: 'prior_month',
      source: 'stores',
    });
  }

  return out;
}

/** Append derived download deltas onto a metrics list (dedupe by key). */
export function withDownloadDeltas(
  metrics: StatsMetric[],
  store: StatsStore | undefined,
  now?: Date,
): StatsMetric[] {
  if (!store) return metrics;
  const total = metrics.find((m) => m.key === 'app.downloads.total')?.valueNum;
  if (typeof total !== 'number') return metrics;
  const derived = deriveDownloadDeltas({
    store,
    currentTotal: total,
    ...(now ? { now } : {}),
  });
  if (derived.length === 0) return metrics;
  const keys = new Set(metrics.map((m) => m.key));
  return [...metrics, ...derived.filter((d) => !keys.has(d.key))];
}
