import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const WindowEnum = z.enum([
  'day',
  'prior_day',
  'week',
  'prior_week',
  'month',
  'prior_month',
  'since_brief',
  'lifetime',
  'point',
]);

const StatsMetricDeclSchema = z.object({
  key: z.string().min(1),
  source: z.string().min(1),
  queryRef: z.string().optional(),
  window: WindowEnum.optional(),
  windows: z.array(WindowEnum).optional(),
  label: z.string().optional(),
});

const StatsSourceDeclSchema = z.object({
  env: z.string().optional(),
  envPrefix: z.string().optional(),
  db: z.string().optional(),
  org: z.string().optional(),
  project: z.string().optional(),
  projectId: z.string().optional(),
  /** Sentry release environment (default production in sentry-api). */
  environment: z.string().optional(),
  package: z.string().optional(),
  appId: z.string().optional(),
  folder: z.string().optional(),
  /** Fallback lifetime downloads when live store APIs are unavailable. */
  downloadsEstimate: z.number().nonnegative().optional(),
}).passthrough();

export const AutonomyConfigSchema = z.object({
  /** Master switch — default on for cataloged ops projects. */
  enabled: z.boolean().default(true),
  /** Classify + ledger only; no Sentry mutate / no P0 delegate. */
  dryRun: z.boolean().default(true),
  sentryResolve: z.boolean().default(false),
  escalateP0: z.boolean().default(false),
  intervalMinutes: z.number().int().min(15).max(24 * 60).default(60),
  quietHours: z
    .object({
      start: z.number().int().min(0).max(23).default(22),
      end: z.number().int().min(0).max(23).default(8),
    })
    .default({ start: 22, end: 8 }),
  maxResolvesPerTick: z.number().int().min(0).max(50).default(5),
  maxP0EscalationsPerDay: z.number().int().min(0).max(20).default(3),
  unsolicitedBriefMaxPerHours: z.number().int().min(1).max(48).default(4),
  /** Local clock HH:mm for scheduled morning brief (project timezone). */
  briefAt: z.string().regex(/^\d{2}:\d{2}$/).default('09:30'),
});

export type AutonomyConfig = z.infer<typeof AutonomyConfigSchema>;

export const ProjectStatsConfigSchema = z.object({
  profile: z.string().min(1).default('generic'),
  /** IANA TZ for calendar day/week/month board windows. */
  timezone: z.string().min(1).default('America/Argentina/Buenos_Aires'),
  metrics: z.array(StatsMetricDeclSchema).default([]),
  sources: z.record(z.string(), StatsSourceDeclSchema).default({}),
  autonomy: z.preprocess((v) => v ?? {}, AutonomyConfigSchema),
});

export type ProjectStatsConfig = z.infer<typeof ProjectStatsConfigSchema>;

export async function loadProjectStatsConfig(
  projectRoot: string,
): Promise<ProjectStatsConfig | undefined> {
  const candidates = [
    path.join(projectRoot, '.jarvis', 'stats.json'),
    path.join(projectRoot, 'stats.json'),
  ];
  for (const file of candidates) {
    try {
      const raw = await readFile(file, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      return ProjectStatsConfigSchema.parse(parsed);
    } catch {
      // try next
    }
  }
  return undefined;
}

/** One-line summary safe for LLM context (no secrets). */
export function redactedStatsCatalog(config: ProjectStatsConfig | undefined): string {
  if (!config) {
    return 'Stats: no .jarvis/stats.json for this project — local git/logs only.';
  }
  const sources = Object.keys(config.sources);
  const keys = config.metrics.map((m) => m.key).slice(0, 24);
  return [
    `Stats profile: ${config.profile}`,
    `Sources (secrets outside repo): ${sources.length > 0 ? sources.join(', ') : 'none'}`,
    `Metrics: ${keys.length > 0 ? keys.join(', ') : 'none configured'}`,
    'When the user asks for ops/stats/downloads/Sentry/inbox/revenue → delegate agentId=stats.',
  ].join('\n');
}
