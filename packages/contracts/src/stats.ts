import { z } from 'zod';

export const StatsMetricWindowSchema = z.enum([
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

export const StatsMetricSchema = z.object({
  key: z.string().min(1).max(120),
  label: z.string().min(1).max(200).optional(),
  valueNum: z.number().optional(),
  valueJson: z.unknown().optional(),
  unit: z.string().max(40).optional(),
  window: StatsMetricWindowSchema.default('point'),
  source: z.string().min(1).max(80),
});

export const StatsInsightSchema = z.object({
  key: z.string().min(1).max(120),
  severity: z.enum(['ok', 'warn', 'alert']).default('ok'),
  message: z.string().min(1).max(500),
  data: z.record(z.string(), z.unknown()).optional(),
});

export const StatsCardKindSchema = z.enum(['kpi', 'sparkline', 'bars', 'list']);

export const StatsCardChartSchema = z.object({
  labels: z.array(z.string().max(8)).min(2).max(16),
  values: z.array(z.number()).min(2).max(16),
});

export const StatsCardSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().min(1).max(80),
  subtitle: z.string().max(160).optional(),
  kind: StatsCardKindSchema,
  value: z.union([z.number(), z.string()]).optional(),
  delta: z.number().optional(),
  unit: z.string().max(40).optional(),
  series: z.array(z.number()).max(64).optional(),
  chart: StatsCardChartSchema.optional(),
  density: z.enum(['compact', 'chart']).optional(),
  items: z.array(z.string().max(200)).max(20).optional(),
  severity: z.enum(['ok', 'warn', 'alert']).default('ok'),
  order: z.number().int().nonnegative().default(0),
}).superRefine((card, ctx) => {
  if (card.chart && card.chart.labels.length !== card.chart.values.length) {
    ctx.addIssue({
      code: 'custom',
      message: 'chart.labels and chart.values must have the same length',
      path: ['chart'],
    });
  }
});

export const StatsComparisonSchema = z.object({
  key: z.string().min(1).max(120),
  current: z.number(),
  baseline: z.number(),
  baselineLabel: z.enum(['yesterday', 'prior_week', 'prior_month']),
  delta: z.number(),
  deltaPct: z.number().nullable(),
});

export const StatsConceptIdSchema = z.enum([
  'bookings',
  'revenue',
  'payments',
  'reliability',
  'support',
  'stores',
]);

export const StatsConceptSchema = z.object({
  id: StatsConceptIdSchema,
  title: z.string().min(1).max(80),
  headlineMetricKey: z.string().min(1).max(120),
  detailMetricKeys: z.array(z.string().min(1).max(120)).max(40),
  alert: z.boolean().default(false),
});

export const StatsSnapshotViewSchema = z.object({
  collectedAt: z.string(),
  lastBriefedAt: z.string().nullable(),
  ok: z.boolean(),
  errors: z.array(z.string()).default([]),
  metrics: z.array(StatsMetricSchema),
  insights: z.array(StatsInsightSchema),
  cards: z.array(StatsCardSchema).default([]),
  concepts: z.array(StatsConceptSchema).default([]),
  comparisons: z.array(StatsComparisonSchema).default([]),
});

export type StatsMetricWindow = z.infer<typeof StatsMetricWindowSchema>;
export type StatsMetric = z.infer<typeof StatsMetricSchema>;
export type StatsInsight = z.infer<typeof StatsInsightSchema>;
export type StatsCard = z.infer<typeof StatsCardSchema>;
export type StatsCardChart = z.infer<typeof StatsCardChartSchema>;
export type StatsCardKind = z.infer<typeof StatsCardKindSchema>;
export type StatsComparison = z.infer<typeof StatsComparisonSchema>;
export type StatsConceptId = z.infer<typeof StatsConceptIdSchema>;
export type StatsConcept = z.infer<typeof StatsConceptSchema>;
export type StatsSnapshotView = z.infer<typeof StatsSnapshotViewSchema>;
