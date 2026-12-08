import type { DossierFact, DossierRecord, StatsSnapshotView } from '@jarvis/contracts';
import type { SpecialistResult } from '../jobs/specialist-result.js';
import type { JobPayload } from './payload.js';
import { defaultTtlHintMs } from './ttl.js';

const HEADLINE_FACT_KEYS = [
  'bookings.created.day',
  'bookings.created.week',
  'bookings.created.prior_week',
  'bookings.created.month',
  'revenue.bookings.day',
  'revenue.bookings.week',
  'revenue.bookings.prior_week',
  'revenue.bookings.month',
  'revenue.bookings.prior_month',
  'bookings.payment_failed.day',
  'bookings.conversion.day',
  'revenue.aov.day',
  'mail.received.day',
  'mail.unread.point',
  'sentry.errors.new.day',
  'sentry.errors.open',
  'app.reviews.week',
  'app.downloads.total',
] as const;

export function buildDossierFromJob(options: {
  agentId: string;
  jobId: string;
  goal: string;
  summary: string;
  specialistResult?: SpecialistResult;
  statsView?: StatsSnapshotView;
  payload?: JobPayload;
  at?: string;
}): Omit<DossierRecord, 'id'> {
  const result = options.specialistResult;
  const facts: DossierFact[] = [];
  const data: Record<string, unknown> = {};

  if (options.agentId === 'stats' && options.statsView) {
    const byKey = new Map(options.statsView.metrics.map((m) => [m.key, m]));
    for (const key of HEADLINE_FACT_KEYS) {
      const m = byKey.get(key);
      if (!m || m.valueNum === undefined) continue;
      facts.push({
        key,
        value: m.valueNum,
        ...(m.label ? { label: m.label } : {}),
        ...(m.window ? { window: m.window } : {}),
      });
    }
    data['collectedAt'] = options.statsView.collectedAt;
    data['comparisons'] = options.statsView.comparisons.slice(0, 12);
    data['concepts'] = options.statsView.concepts.map((c) => ({
      id: c.id,
      title: c.title,
      headlineMetricKey: c.headlineMetricKey,
      alert: c.alert,
    }));
  }

  if (options.payload) {
    data['output'] = options.payload.output;
    data['outputKind'] = options.payload.kind;
  }

  // Always keep specialist artifacts/sources; surface artifact paths as facts too.
  for (const art of result?.artifacts ?? []) {
    if (facts.length >= 40) break;
    facts.push({ key: 'artifact', value: art, label: 'Artifact' });
  }

  return {
    agentId: options.agentId,
    jobId: options.jobId,
    goal: options.goal.slice(0, 2_000),
    at: options.at ?? new Date().toISOString(),
    summary: options.summary.slice(0, 4_000),
    artifacts: result?.artifacts ?? [],
    sources: result?.sources ?? [],
    facts,
    ...(Object.keys(data).length > 0 ? { data } : {}),
    ttlHintMs: defaultTtlHintMs(options.agentId),
  };
}
