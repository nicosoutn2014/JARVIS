import type { StatsCard, StatsComparison, StatsMetric } from '@jarvis/contracts';
import { bucketByMonth, parseLabeledChart } from './chart-series.js';
import type { StatsStore } from './store.js';

export type HudCardSpec = {
  id: string;
  title: string;
  metricKey?: string;
  kind?: StatsCard['kind'];
  subtitle?: string;
  severity?: StatsCard['severity'];
  order?: number;
};

function chartForMetric(
  metric: StatsMetric,
  byKey: Map<string, StatsMetric>,
  store: StatsStore | undefined,
): StatsCard['chart'] | undefined {
  if (metric.key === 'bookings.created.week' || metric.key === 'bookings.created.week_days') {
    return parseLabeledChart(byKey.get('bookings.created.week_days')?.valueJson);
  }
  const fromJson = parseLabeledChart(metric.valueJson);
  if (fromJson) return fromJson;
  if (
    metric.key.startsWith('app.downloads.') &&
    store
  ) {
    return bucketByMonth(store.seriesTimedForKey('app.downloads.total', 120), 12);
  }
  return undefined;
}

function defaultTitle(key: string): string {
  const map: Record<string, string> = {
    'bookings.created.week': 'Created this week',
    'bookings.created.day': 'Created today',
    'bookings.completed.week': 'Completed week',
    'bookings.completed.day': 'Completed today',
    'bookings.cancelled.week': 'Cancelled week',
    'bookings.cancelled.day': 'Cancelled today',
    'bookings.payment_failed.week': 'Failed payments week',
    'bookings.payment_failed.day': 'Failed payments',
    'bookings.conversion.week': 'Conversion week',
    'bookings.conversion.day': 'Conversion today',
    'revenue.bookings.day': 'Revenue today',
    'revenue.bookings.week': 'Revenue week',
    'revenue.bookings.month': 'Revenue month',
    'revenue.bookings.prior_month': 'Revenue prior month',
    'revenue.aov.day': 'AOV today',
    'revenue.aov.week': 'AOV week',
    'revenue.aov.month': 'AOV month',
    'app.downloads.total': 'Downloads',
    'app.downloads.delta.week': 'Downloads week',
    'app.downloads.delta.month': 'Downloads month',
  };
  return map[key] ?? key;
}

function subtitleFor(
  metric: StatsMetric,
  deltaPct: number | undefined,
): string | undefined {
  let base: string | undefined;
  switch (metric.window) {
    case 'day':
      base = 'today';
      break;
    case 'week':
      base = '7d';
      break;
    case 'month':
      base = 'month';
      break;
    case 'prior_month':
      base = 'prior month';
      break;
    case 'lifetime':
      base = 'lifetime';
      break;
    default:
      base = metric.window === 'point' ? undefined : metric.window;
  }
  if (typeof deltaPct === 'number') {
    const sign = deltaPct > 0 ? '+' : '';
    return `${base ?? 'vs prior'} (${sign}${String(deltaPct)}% vs prior)`;
  }
  return base;
}

/**
 * Build a StatsCard from a metric key (server fills value/chart/delta).
 */
export function hydrateCardFromMetric(options: {
  spec: HudCardSpec;
  metrics: StatsMetric[];
  comparisons?: StatsComparison[];
  store?: StatsStore;
  order?: number;
}): StatsCard | undefined {
  const key = options.spec.metricKey ?? options.spec.id;
  const byKey = new Map(options.metrics.map((m) => [m.key, m]));
  const metric = byKey.get(key);
  if (!metric || typeof metric.valueNum !== 'number') return undefined;

  const cmp = options.comparisons?.find((c) => c.key === key);
  const deltaPct = cmp?.deltaPct ?? undefined;
  const chart = chartForMetric(metric, byKey, options.store);
  const kind =
    options.spec.kind ??
    (chart ? (chart.labels.length <= 7 ? 'bars' : 'sparkline') : 'kpi');
  const severity =
    options.spec.severity ??
    (key.includes('payment_failed') || key.includes('sentry')
      ? metric.valueNum > 0
        ? 'alert'
        : 'ok'
      : 'ok');

  const card: StatsCard = {
    id: options.spec.id,
    title: options.spec.title || defaultTitle(key),
    kind,
    value: metric.valueNum,
    density: chart ? 'chart' : 'compact',
    severity,
    order: options.spec.order ?? options.order ?? 0,
    ...(metric.unit ? { unit: metric.unit } : {}),
    ...(chart ? { chart } : {}),
    ...(typeof deltaPct === 'number' ? { delta: deltaPct } : {}),
  };
  const sub = options.spec.subtitle ?? subtitleFor(metric, deltaPct ?? undefined);
  if (sub) card.subtitle = sub;
  return card;
}

export function hydrateCardsFromKeys(options: {
  keys: string[];
  metrics: StatsMetric[];
  comparisons?: StatsComparison[];
  store?: StatsStore;
  titles?: Record<string, string>;
}): StatsCard[] {
  const cards: StatsCard[] = [];
  for (const [i, key] of options.keys.entries()) {
    const card = hydrateCardFromMetric({
      spec: {
        id: key,
        title: options.titles?.[key] ?? defaultTitle(key),
        metricKey: key,
      },
      metrics: options.metrics,
      ...(options.comparisons ? { comparisons: options.comparisons } : {}),
      ...(options.store ? { store: options.store } : {}),
      order: i,
    });
    if (card) cards.push(card);
  }
  return cards;
}
