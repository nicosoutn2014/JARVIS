import type { StatsCard, StatsComparison, StatsInsight, StatsMetric } from '@jarvis/contracts';
import { bucketByMonth, parseLabeledChart } from './chart-series.js';
import type { StatsStore } from './store.js';

/** Soft cap so the cinematic HUD stays readable. */
const MAX_HUD_CARDS = 5;

type Candidate = {
  key: string;
  title: string;
  /** Lower = earlier. Alerts sit in the 0–9 band. */
  priority: number;
  metric: StatsMetric;
  deltaPct?: number;
};

function severityFor(key: string, value: number): StatsCard['severity'] {
  if (key.includes('sentry') || key.includes('payment_failed')) {
    return value > 0 ? 'alert' : 'ok';
  }
  if (key.includes('mail') || key.includes('reviews')) {
    return value > 0 ? 'warn' : 'ok';
  }
  return 'ok';
}

function pickWindowMetric(
  byKey: Map<string, StatsMetric>,
  keys: string[],
): StatsMetric | undefined {
  for (const key of keys) {
    const m = byKey.get(key);
    if (m && typeof m.valueNum === 'number') return m;
  }
  return undefined;
}

/** Prefer first key with a positive numeric value (skips stub zeros). */
function pickPositiveMetric(
  byKey: Map<string, StatsMetric>,
  keys: string[],
): StatsMetric | undefined {
  for (const key of keys) {
    const m = byKey.get(key);
    if (m && typeof m.valueNum === 'number' && m.valueNum > 0) return m;
  }
  return undefined;
}

function revenueTitle(metric: StatsMetric): string {
  switch (metric.window) {
    case 'day':
      return 'Revenue today';
    case 'week':
      return 'Revenue week';
    case 'month':
      return 'Revenue month';
    case 'prior_month':
      return 'Revenue prior month';
    default:
      return 'Revenue';
  }
}

function subtitleFor(window: StatsMetric['window']): string | undefined {
  switch (window) {
    case 'day':
      return 'today';
    case 'prior_day':
      return 'yesterday';
    case 'week':
      return '7d';
    case 'prior_week':
      return 'prior week';
    case 'month':
      return 'month';
    case 'prior_month':
      return 'prior month';
    case 'lifetime':
      return 'lifetime';
    case 'point':
      return undefined;
    default:
      return window === 'since_brief' ? undefined : window;
  }
}

function chartForCandidate(
  c: Candidate,
  byKey: Map<string, StatsMetric>,
  store: StatsStore | undefined,
): StatsCard['chart'] | undefined {
  if (c.key === 'bookings.created.week' || c.key === 'bookings.created.week_days') {
    const weekDays = byKey.get('bookings.created.week_days');
    const parsed = parseLabeledChart(weekDays?.valueJson);
    if (parsed) return parsed;
  }
  if (
    (c.key === 'app.downloads.total' ||
      c.key === 'app.downloads.delta.week' ||
      c.key === 'app.downloads.delta.month') &&
    store
  ) {
    const timed = store.seriesTimedForKey('app.downloads.total', 120);
    return bucketByMonth(timed, 12);
  }
  return undefined;
}

/**
 * Build a short, high-signal HUD card set.
 * Hides stub zeros (downloads), quiet zeros, and inbox topic lists.
 */
export function buildStatsCards(options: {
  metrics: StatsMetric[];
  insights: StatsInsight[];
  store?: StatsStore;
  comparisons?: StatsComparison[];
}): StatsCard[] {
  const byKey = new Map(options.metrics.map((m) => [m.key, m]));
  const cmpByKey = new Map((options.comparisons ?? []).map((c) => [c.key, c]));
  const candidates: Candidate[] = [];

  const sentry =
    byKey.get('sentry.errors.new.day') ?? byKey.get('sentry.errors.new');
  if (sentry && typeof sentry.valueNum === 'number' && sentry.valueNum > 0) {
    candidates.push({
      key: sentry.key,
      title: 'Sentry new',
      priority: 0,
      metric: sentry,
    });
  }

  const failed =
    byKey.get('bookings.payment_failed.day') ??
    byKey.get('bookings.payment_failed.week');
  if (failed && typeof failed.valueNum === 'number' && failed.valueNum > 0) {
    candidates.push({
      key: failed.key,
      title: 'Failed payments',
      priority: 1,
      metric: failed,
    });
  }

  const mail = byKey.get('mail.received.day');
  if (mail && typeof mail.valueNum === 'number' && mail.valueNum > 0) {
    const mailDelta = cmpByKey.get('mail.received.day')?.deltaPct;
    candidates.push({
      key: mail.key,
      title: 'Mail today',
      priority: 2,
      metric: mail,
      ...(typeof mailDelta === 'number' ? { deltaPct: mailDelta } : {}),
    });
  }

  const reviews =
    byKey.get('app.reviews.day') ??
    byKey.get('app.reviews.week') ??
    byKey.get('app.reviews.new');
  if (reviews && typeof reviews.valueNum === 'number' && reviews.valueNum > 0) {
    candidates.push({
      key: reviews.key,
      title: 'New reviews',
      priority: 3,
      metric: reviews,
    });
  }

  const bookingsDay = byKey.get('bookings.created.day');
  const bookingsWeek = byKey.get('bookings.created.week');
  const weekChart = parseLabeledChart(byKey.get('bookings.created.week_days')?.valueJson);
  const preferWeekChart =
    Boolean(weekChart) &&
    bookingsWeek &&
    typeof bookingsWeek.valueNum === 'number' &&
    bookingsWeek.valueNum > 0;

  if (preferWeekChart && bookingsWeek) {
    const d = cmpByKey.get('bookings.created.week')?.deltaPct;
    candidates.push({
      key: bookingsWeek.key,
      title: 'Created this week',
      priority: 10,
      metric: bookingsWeek,
      ...(typeof d === 'number' ? { deltaPct: d } : {}),
    });
  } else if (bookingsDay && typeof bookingsDay.valueNum === 'number' && bookingsDay.valueNum > 0) {
    const d = cmpByKey.get('bookings.created.day')?.deltaPct;
    candidates.push({
      key: bookingsDay.key,
      title: 'Created today',
      priority: 10,
      metric: bookingsDay,
      ...(typeof d === 'number' ? { deltaPct: d } : {}),
    });
  } else if (
    bookingsWeek &&
    typeof bookingsWeek.valueNum === 'number' &&
    bookingsWeek.valueNum > 0
  ) {
    const d = cmpByKey.get('bookings.created.week')?.deltaPct;
    candidates.push({
      key: bookingsWeek.key,
      title: 'Created this week',
      priority: 10,
      metric: bookingsWeek,
      ...(typeof d === 'number' ? { deltaPct: d } : {}),
    });
  }

  const revenue = pickPositiveMetric(byKey, [
    'revenue.bookings.day',
    'revenue.bookings.week',
    'revenue.bookings.month',
    'revenue.bookings.prior_month',
  ]);
  if (revenue) {
    const d = cmpByKey.get(revenue.key)?.deltaPct;
    candidates.push({
      key: revenue.key,
      title: revenueTitle(revenue),
      priority: 11,
      metric: revenue,
      ...(typeof d === 'number' ? { deltaPct: d } : {}),
    });
  }

  const dlWeek = byKey.get('app.downloads.delta.week');
  const dlMonth = byKey.get('app.downloads.delta.month');
  const downloadsTotal = byKey.get('app.downloads.total');
  if (dlWeek && typeof dlWeek.valueNum === 'number') {
    const d = cmpByKey.get(dlWeek.key)?.deltaPct;
    candidates.push({
      key: dlWeek.key,
      title: 'Downloads week',
      priority: 12,
      metric: dlWeek,
      ...(typeof d === 'number' ? { deltaPct: d } : {}),
    });
  } else if (dlMonth && typeof dlMonth.valueNum === 'number' && dlMonth.valueNum > 0) {
    const d = cmpByKey.get(dlMonth.key)?.deltaPct;
    candidates.push({
      key: dlMonth.key,
      title: 'Downloads month',
      priority: 12,
      metric: dlMonth,
      ...(typeof d === 'number' ? { deltaPct: d } : {}),
    });
  } else if (
    downloadsTotal &&
    typeof downloadsTotal.valueNum === 'number' &&
    downloadsTotal.valueNum > 0
  ) {
    candidates.push({
      key: downloadsTotal.key,
      title: 'Downloads',
      priority: 12,
      metric: downloadsTotal,
    });
  }

  if (candidates.length === 0) {
    const calm =
      pickWindowMetric(byKey, ['bookings.created.week', 'bookings.created.day']) ??
      byKey.get('mail.received.day') ??
      byKey.get('sentry.errors.new.day') ??
      byKey.get('sentry.errors.new');
    if (calm && typeof calm.valueNum === 'number') {
      candidates.push({
        key: calm.key,
        title: calm.label ?? calm.key,
        priority: 50,
        metric: calm,
      });
    }
  }

  candidates.sort((a, b) => a.priority - b.priority);
  const selected = candidates.slice(0, MAX_HUD_CARDS);
  const cards: StatsCard[] = [];

  for (const [index, c] of selected.entries()) {
    const value = c.metric.valueNum ?? 0;
    const chart = chartForCandidate(c, byKey, options.store);
    const card: StatsCard = {
      id: c.key,
      title: c.title,
      kind: chart ? (chart.labels.length <= 7 ? 'bars' : 'sparkline') : 'kpi',
      value,
      density: chart ? 'chart' : 'compact',
      ...(c.metric.unit ? { unit: c.metric.unit } : {}),
      ...(chart ? { chart } : {}),
      ...(typeof c.deltaPct === 'number' ? { delta: c.deltaPct } : {}),
      severity: severityFor(c.key, value),
      order: index,
    };
    const sub = subtitleFor(c.metric.window);
    if (sub) card.subtitle = sub;
    if (typeof c.deltaPct === 'number') {
      const sign = c.deltaPct > 0 ? '+' : '';
      card.subtitle = `${card.subtitle ?? 'today'} (${sign}${String(c.deltaPct)}% vs prior)`;
    }
    cards.push(card);
  }

  if (cards.length < MAX_HUD_CARDS) {
    const shownKeys = new Set(cards.map((card) => card.id));
    const alerts = options.insights.filter((i) => {
      if (i.severity !== 'alert' && i.severity !== 'warn') return false;
      if (i.key.includes('stub') || i.key.includes('downloads_pending')) return false;
      if (i.key.includes('unconfigured')) return false;
      if (
        i.key.includes('sentry') &&
        (shownKeys.has('sentry.errors.new') || shownKeys.has('sentry.errors.new.day'))
      ) {
        return false;
      }
      if (i.key.includes('imap') || i.key.includes('mail')) {
        if (shownKeys.has('mail.received.day')) return false;
      }
      return true;
    });
    if (alerts.length > 0) {
      cards.push({
        id: 'insights',
        title: 'Attention',
        kind: 'list',
        density: 'compact',
        items: alerts.map((a) => a.message).slice(0, 4),
        severity: alerts.some((a) => a.severity === 'alert') ? 'alert' : 'warn',
        order: cards.length,
      });
    }
  }

  return cards.sort((a, b) => a.order - b.order).slice(0, MAX_HUD_CARDS);
}
