import type { StatsInsight, StatsMetric } from '@jarvis/contracts';
import type { ProjectStatsConfig } from '../config.js';

export interface CollectorContext {
  projectRoot: string;
  config: ProjectStatsConfig;
  secrets: Record<string, string>;
  /** Legacy brief cursor (unused by calendar windows; kept for API compat). */
  sinceBriefAt: string | undefined;
  signal: AbortSignal;
}

export interface CollectorResult {
  source: string;
  ok: boolean;
  error?: string;
  metrics: StatsMetric[];
  insights: StatsInsight[];
}

export type StatsCollector = (ctx: CollectorContext) => Promise<CollectorResult>;
