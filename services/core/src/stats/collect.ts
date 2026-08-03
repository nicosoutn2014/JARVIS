import type { StatsInsight, StatsMetric, StatsSnapshotView } from '@jarvis/contracts';
import {
  loadProjectStatsConfig,
  ProjectStatsConfigSchema,
  type ProjectStatsConfig,
} from './config.js';
import { loadProjectSecrets } from './secrets.js';
import { collectHeartbeat } from './collectors/heartbeat.js';
import { collectMongo } from './collectors/mongo.js';
import { collectSentry } from './collectors/sentry.js';
import { collectImap } from './collectors/imap.js';
import { collectStores } from './collectors/stores.js';
import type { CollectorResult, StatsCollector } from './collectors/types.js';
import type { StatsStore } from './store.js';
import { buildStatsCards } from './cards.js';
import { buildComparisons } from './comparisons.js';
import { buildConcepts } from './concepts.js';
import { withDownloadDeltas } from './download-deltas.js';

const COLLECTORS: StatsCollector[] = [
  collectHeartbeat,
  collectMongo,
  collectSentry,
  collectImap,
  collectStores,
];

export interface CollectResult {
  snapshotId: string;
  view: StatsSnapshotView;
}

function enrichView(
  store: StatsStore,
  metrics: StatsMetric[],
  insights: StatsInsight[],
  collectedAt: string,
  ok: boolean,
  errors: string[],
): StatsSnapshotView {
  const enrichedMetrics = withDownloadDeltas(metrics, store);
  const comparisons = buildComparisons({ metrics: enrichedMetrics, store });
  const concepts = buildConcepts({
    metrics: enrichedMetrics,
    insights,
    comparisons,
  });
  const cards = buildStatsCards({
    metrics: enrichedMetrics,
    insights,
    store,
    comparisons,
  });
  return {
    collectedAt,
    lastBriefedAt: store.lastBriefedAt() ?? null,
    ok,
    errors,
    metrics: enrichedMetrics,
    insights,
    cards,
    concepts,
    comparisons,
  };
}

export async function runStatsCollect(options: {
  projectRoot: string;
  store: StatsStore;
  signal?: AbortSignal;
  config?: ProjectStatsConfig;
}): Promise<CollectResult> {
  const config =
    options.config ??
    (await loadProjectStatsConfig(options.projectRoot)) ??
    ProjectStatsConfigSchema.parse({ profile: 'generic', metrics: [], sources: {} });
  const secrets = await loadProjectSecrets(options.projectRoot);
  const signal = options.signal ?? new AbortController().signal;
  // Retained for API compat; collectors use calendar windows, not since_brief.
  const sinceBriefAt = options.store.lastBriefedAt();

  const results: CollectorResult[] = [];
  for (const collector of COLLECTORS) {
    if (signal.aborted) break;
    try {
      results.push(
        await collector({
          projectRoot: options.projectRoot,
          config,
          secrets,
          sinceBriefAt,
          signal,
        }),
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'collector_failed';
      results.push({
        source: 'unknown',
        ok: false,
        error: message,
        metrics: [],
        insights: [
          {
            key: 'collector.crash',
            severity: 'warn',
            message,
          },
        ],
      });
    }
  }

  const metrics: StatsMetric[] = results.flatMap((r) => r.metrics);
  const insights: StatsInsight[] = results.flatMap((r) => r.insights);
  const errors = results.filter((r) => !r.ok).map((r) => r.error ?? r.source);
  const ok = results.some((r) => r.ok);

  const record = options.store.insertSnapshot({
    ok,
    ...(errors.length > 0 ? { error: errors.join('; ') } : {}),
    metrics,
    insights,
  });

  return {
    snapshotId: record.id,
    view: enrichView(options.store, metrics, insights, record.collectedAt, ok, errors),
  };
}

export function viewFromStore(store: StatsStore): StatsSnapshotView | undefined {
  const latest = store.latestSnapshot();
  if (!latest) return undefined;
  return enrichView(
    store,
    latest.metrics,
    latest.insights,
    latest.collectedAt,
    latest.ok,
    latest.error ? [latest.error] : [],
  );
}
