import type {
  StatsComparison,
  StatsConcept,
  StatsConceptId,
  StatsInsight,
  StatsMetric,
} from '@jarvis/contracts';

type ConceptDef = {
  id: StatsConceptId;
  title: string;
  headlineCandidates: string[];
  detailPrefixes: string[];
  alertKeys: string[];
};

const DEFS: ConceptDef[] = [
  {
    id: 'bookings',
    title: 'Bookings',
    headlineCandidates: ['bookings.created.day', 'bookings.created.week'],
    detailPrefixes: [
      'bookings.created.',
      'bookings.completed.',
      'bookings.cancelled.',
      'bookings.conversion.',
    ],
    alertKeys: [],
  },
  {
    id: 'revenue',
    title: 'Revenue',
    headlineCandidates: ['revenue.bookings.day', 'revenue.bookings.week', 'revenue.aov.day'],
    detailPrefixes: ['revenue.bookings.', 'revenue.aov.'],
    alertKeys: [],
  },
  {
    id: 'payments',
    title: 'Payments',
    headlineCandidates: ['bookings.payment_failed.day', 'bookings.payment_failed.week'],
    detailPrefixes: ['bookings.payment_failed.'],
    alertKeys: ['bookings.payment_failed.day'],
  },
  {
    id: 'reliability',
    title: 'Reliability',
    headlineCandidates: ['sentry.errors.new.day', 'sentry.errors.new', 'sentry.errors.open'],
    detailPrefixes: ['sentry.errors.'],
    alertKeys: ['sentry.errors.new.day', 'sentry.errors.new'],
  },
  {
    id: 'support',
    title: 'Support',
    headlineCandidates: ['mail.received.day', 'mail.unread.point'],
    detailPrefixes: ['mail.received.', 'mail.unread.'],
    alertKeys: [],
  },
  {
    id: 'stores',
    title: 'Stores',
    headlineCandidates: [
      'app.downloads.delta.week',
      'app.downloads.delta.month',
      'app.reviews.new',
      'app.reviews.week',
      'app.downloads.total',
    ],
    detailPrefixes: ['app.reviews.', 'app.downloads.'],
    alertKeys: [],
  },
];

function byKey(metrics: StatsMetric[]): Map<string, StatsMetric> {
  return new Map(metrics.map((m) => [m.key, m]));
}

function absDeltaPct(
  comparisons: StatsComparison[],
  key: string,
): number {
  const c = comparisons.find((x) => x.key === key);
  if (!c || c.deltaPct === null) return 0;
  return Math.abs(c.deltaPct);
}

/**
 * Map metrics into board concepts with a single headline each.
 * Alerts win; otherwise prefer day KPIs with the largest |deltaPct|.
 */
export function buildConcepts(options: {
  metrics: StatsMetric[];
  insights: StatsInsight[];
  comparisons: StatsComparison[];
}): StatsConcept[] {
  const map = byKey(options.metrics);
  const concepts: StatsConcept[] = [];

  for (const def of DEFS) {
    const detailMetricKeys = options.metrics
      .filter((m) => def.detailPrefixes.some((p) => m.key.startsWith(p)))
      .map((m) => m.key)
      .sort();
    if (detailMetricKeys.length === 0) continue;

    let alert = false;
    for (const k of def.alertKeys) {
      const m = map.get(k);
      if (m && typeof m.valueNum === 'number' && m.valueNum > 0) {
        alert = true;
        break;
      }
    }
    if (
      def.id === 'reliability' &&
      options.insights.some((i) => i.key.includes('sentry') && i.severity === 'alert')
    ) {
      alert = true;
    }
    if (
      def.id === 'payments' &&
      options.insights.some((i) => i.key.includes('payment_failed') && i.severity === 'alert')
    ) {
      alert = true;
    }

    let headlineMetricKey =
      def.headlineCandidates.find((k) => map.has(k) && typeof map.get(k)?.valueNum === 'number') ??
      detailMetricKeys[0]!;

    if (!alert) {
      let best = headlineMetricKey;
      let bestScore = absDeltaPct(options.comparisons, best);
      for (const k of def.headlineCandidates) {
        if (!map.has(k)) continue;
        const score = absDeltaPct(options.comparisons, k);
        if (score > bestScore) {
          best = k;
          bestScore = score;
        }
      }
      headlineMetricKey = best;
    } else {
      const alertKey = def.alertKeys.find(
        (k) => map.has(k) && (map.get(k)?.valueNum ?? 0) > 0,
      );
      if (alertKey) headlineMetricKey = alertKey;
    }

    concepts.push({
      id: def.id,
      title: def.title,
      headlineMetricKey,
      detailMetricKeys,
      alert,
    });
  }

  // Alerts first, then stable id order.
  const order = new Map(DEFS.map((d, i) => [d.id, i]));
  concepts.sort((a, b) => {
    if (a.alert !== b.alert) return a.alert ? -1 : 1;
    return (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99);
  });

  return concepts;
}

export function filterConceptView(options: {
  conceptId: StatsConceptId;
  metrics: StatsMetric[];
  insights: StatsInsight[];
  comparisons: StatsComparison[];
  concepts: StatsConcept[];
}): {
  concept: StatsConcept | undefined;
  metrics: StatsMetric[];
  insights: StatsInsight[];
  comparisons: StatsComparison[];
} {
  const concept = options.concepts.find((c) => c.id === options.conceptId);
  if (!concept) {
    return { concept: undefined, metrics: [], insights: [], comparisons: [] };
  }
  const keySet = new Set(concept.detailMetricKeys);
  keySet.add(concept.headlineMetricKey);
  const metrics = options.metrics.filter((m) => keySet.has(m.key));
  const comparisons = options.comparisons.filter((c) => keySet.has(c.key));
  const insights = options.insights.filter((i) => {
    if (options.conceptId === 'bookings') {
      return i.key.includes('mongo') || i.key.includes('booking');
    }
    if (options.conceptId === 'payments') return i.key.includes('payment');
    if (options.conceptId === 'reliability') return i.key.includes('sentry');
    if (options.conceptId === 'support') return i.key.includes('imap') || i.key.includes('mail');
    if (options.conceptId === 'stores') return i.key.includes('store') || i.key.includes('play') || i.key.includes('apple');
    if (options.conceptId === 'revenue') return i.key.includes('mongo') || i.key.includes('revenue');
    return false;
  });
  return { concept, metrics, insights, comparisons };
}
