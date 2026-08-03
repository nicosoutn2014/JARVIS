import type { StatsComparison, StatsMetric } from '@jarvis/contracts';
import type { StatsStore } from './store.js';

const PAIRS: Array<{
  currentKey: string;
  priorKey: string;
  baselineLabel: StatsComparison['baselineLabel'];
  lookbackMs: number;
}> = [
  {
    currentKey: 'bookings.created.day',
    priorKey: 'bookings.created.prior_day',
    baselineLabel: 'yesterday',
    lookbackMs: 86_400_000,
  },
  {
    currentKey: 'bookings.created.week',
    priorKey: 'bookings.created.prior_week',
    baselineLabel: 'prior_week',
    lookbackMs: 7 * 86_400_000,
  },
  {
    currentKey: 'bookings.created.month',
    priorKey: 'bookings.created.prior_month',
    baselineLabel: 'prior_month',
    lookbackMs: 30 * 86_400_000,
  },
  {
    currentKey: 'revenue.bookings.day',
    priorKey: 'revenue.bookings.prior_day',
    baselineLabel: 'yesterday',
    lookbackMs: 86_400_000,
  },
  {
    currentKey: 'revenue.bookings.week',
    priorKey: 'revenue.bookings.prior_week',
    baselineLabel: 'prior_week',
    lookbackMs: 7 * 86_400_000,
  },
  {
    currentKey: 'revenue.bookings.month',
    priorKey: 'revenue.bookings.prior_month',
    baselineLabel: 'prior_month',
    lookbackMs: 30 * 86_400_000,
  },
  {
    currentKey: 'mail.received.day',
    priorKey: 'mail.received.prior_day',
    baselineLabel: 'yesterday',
    lookbackMs: 86_400_000,
  },
  {
    currentKey: 'sentry.errors.new.day',
    priorKey: 'sentry.errors.new.prior_day',
    baselineLabel: 'yesterday',
    lookbackMs: 86_400_000,
  },
  {
    currentKey: 'app.downloads.delta.week',
    priorKey: 'app.downloads.delta.prior_week',
    baselineLabel: 'prior_week',
    lookbackMs: 7 * 86_400_000,
  },
  {
    currentKey: 'app.downloads.delta.month',
    priorKey: 'app.downloads.delta.prior_month',
    baselineLabel: 'prior_month',
    lookbackMs: 30 * 86_400_000,
  },
];

function num(metrics: StatsMetric[], key: string): number | undefined {
  const m = metrics.find((x) => x.key === key);
  return typeof m?.valueNum === 'number' ? m.valueNum : undefined;
}

function deltaPct(current: number, baseline: number): number | null {
  if (baseline === 0) return current === 0 ? 0 : null;
  return Math.round(((current - baseline) / baseline) * 1000) / 10;
}

/**
 * Build comparisons from prior_* on the latest snapshot; fall back to the same
 * key on a historical snapshot (no collector re-run).
 */
export function buildComparisons(options: {
  metrics: StatsMetric[];
  store?: StatsStore;
  now?: Date;
}): StatsComparison[] {
  const now = options.now ?? new Date();
  const out: StatsComparison[] = [];

  for (const pair of PAIRS) {
    const current = num(options.metrics, pair.currentKey);
    if (current === undefined) continue;

    let baseline = num(options.metrics, pair.priorKey);
    if (baseline === undefined && options.store) {
      const hist = options.store.snapshotNearest(
        new Date(now.getTime() - pair.lookbackMs).toISOString(),
      );
      if (hist && hist.id !== options.store.latestSnapshot()?.id) {
        // Prefer same current key on that snapshot (rolling/calendar value then).
        baseline = num(hist.metrics, pair.currentKey) ?? num(hist.metrics, pair.priorKey);
      }
    }
    if (baseline === undefined) continue;

    out.push({
      key: pair.currentKey,
      current,
      baseline,
      baselineLabel: pair.baselineLabel,
      delta: current - baseline,
      deltaPct: deltaPct(current, baseline),
    });
  }

  return out;
}
