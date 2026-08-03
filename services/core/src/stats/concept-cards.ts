import type {
  StatsCard,
  StatsComparison,
  StatsConceptId,
  StatsMetric,
} from '@jarvis/contracts';
import { hydrateCardsFromKeys } from './hydrate-card.js';
import type { StatsStore } from './store.js';

const MAX_CONCEPT_CARDS = 5;

function pickKeys(
  metrics: StatsMetric[],
  candidates: string[],
): string[] {
  const byKey = new Map(metrics.map((m) => [m.key, m]));
  const out: string[] = [];
  for (const key of candidates) {
    const m = byKey.get(key);
    if (m && typeof m.valueNum === 'number') out.push(key);
  }
  return out;
}

/**
 * Server-side concept packs for cinematic HUD expands.
 * Numbers always come from snapshot metrics.
 */
export function buildConceptCards(options: {
  conceptId: StatsConceptId;
  metrics: StatsMetric[];
  comparisons?: StatsComparison[];
  store?: StatsStore;
}): StatsCard[] {
  const { conceptId, metrics, comparisons, store } = options;
  let keys: string[] = [];

  switch (conceptId) {
    case 'bookings':
      keys = pickKeys(metrics, [
        'bookings.created.week',
        'bookings.created.day',
        'bookings.completed.week',
        'bookings.completed.day',
        'bookings.cancelled.week',
        'bookings.cancelled.day',
        'bookings.payment_failed.week',
        'bookings.payment_failed.day',
        'bookings.conversion.week',
        'bookings.conversion.day',
      ]);
      // Prefer week variants; drop day twin if week present.
      keys = dedupeWindowFamily(keys, [
        'bookings.created',
        'bookings.completed',
        'bookings.cancelled',
        'bookings.payment_failed',
        'bookings.conversion',
      ]);
      break;
    case 'revenue':
      keys = pickKeys(metrics, [
        'revenue.bookings.day',
        'revenue.bookings.week',
        'revenue.bookings.month',
        'revenue.bookings.prior_month',
        'revenue.aov.day',
        'revenue.aov.week',
        'revenue.aov.month',
      ]);
      // Keep at most one bookings revenue window (prefer positive current).
      keys = preferRevenueWindows(keys, metrics);
      break;
    case 'payments':
      keys = pickKeys(metrics, [
        'bookings.payment_failed.day',
        'bookings.payment_failed.week',
        'bookings.payment_failed.month',
      ]);
      break;
    case 'reliability':
      keys = pickKeys(metrics, [
        'sentry.errors.new.day',
        'sentry.errors.new',
        'sentry.errors.open',
      ]);
      break;
    case 'support':
      keys = pickKeys(metrics, ['mail.received.day', 'mail.unread.point']);
      break;
    case 'stores':
      keys = pickKeys(metrics, [
        'app.downloads.delta.week',
        'app.downloads.delta.month',
        'app.downloads.total',
        'app.reviews.week',
        'app.reviews.day',
        'app.reviews.new',
      ]);
      break;
    default:
      keys = [];
  }

  return hydrateCardsFromKeys({
    keys: keys.slice(0, MAX_CONCEPT_CARDS),
    metrics,
    ...(comparisons ? { comparisons } : {}),
    ...(store ? { store } : {}),
  });
}

function dedupeWindowFamily(keys: string[], families: string[]): string[] {
  const set = new Set(keys);
  for (const fam of families) {
    const week = `${fam}.week`;
    const day = `${fam}.day`;
    if (set.has(week) && set.has(day)) set.delete(day);
  }
  return keys.filter((k) => set.has(k));
}

function preferRevenueWindows(keys: string[], metrics: StatsMetric[]): string[] {
  const byKey = new Map(metrics.map((m) => [m.key, m]));
  const revenueOrder = [
    'revenue.bookings.day',
    'revenue.bookings.week',
    'revenue.bookings.month',
    'revenue.bookings.prior_month',
  ];
  let chosen: string | undefined;
  for (const k of revenueOrder) {
    const m = byKey.get(k);
    if (m && typeof m.valueNum === 'number' && m.valueNum > 0) {
      chosen = k;
      break;
    }
  }
  const aov = keys.filter((k) => k.startsWith('revenue.aov.'));
  const out = chosen ? [chosen, ...aov] : aov;
  return out.filter((k, i) => out.indexOf(k) === i);
}

/** Headline card id for focus after a concept expand. */
export function conceptFocusCardId(
  conceptId: StatsConceptId,
  cards: StatsCard[],
): string | undefined {
  if (cards.length === 0) return undefined;
  const prefer: Record<StatsConceptId, string[]> = {
    bookings: ['bookings.created.week', 'bookings.created.day'],
    revenue: [
      'revenue.bookings.day',
      'revenue.bookings.week',
      'revenue.bookings.month',
      'revenue.bookings.prior_month',
    ],
    payments: ['bookings.payment_failed.day', 'bookings.payment_failed.week'],
    reliability: ['sentry.errors.new.day', 'sentry.errors.new'],
    support: ['mail.received.day'],
    stores: [
      'app.downloads.delta.week',
      'app.downloads.delta.month',
      'app.downloads.total',
    ],
  };
  for (const id of prefer[conceptId] ?? []) {
    if (cards.some((c) => c.id === id)) return id;
  }
  return cards[0]?.id;
}
