import { z } from 'zod';

export const ResultPanelKindSchema = z.enum([
  'table',
  'chart',
  'markdown',
  'diagram',
  'mockup',
  /** @deprecated Prefer `mockup` + `html`. Kept so in-session panels still parse. */
  'wireframe',
]);

export const ResultPanelChartSchema = z.object({
  labels: z.array(z.string().max(40)).min(1).max(24),
  values: z.array(z.number()).min(1).max(24),
});

/**
 * Generic showable dig-in payload. Columns/rows/series/body/source/html
 * are chosen at call time by the model — no domain-specific shapes.
 */
export const ResultPanelSchema = z
  .object({
    kind: ResultPanelKindSchema,
    title: z.string().min(1).max(120),
    subtitle: z.string().max(240).optional(),
    columns: z.array(z.string().max(80)).max(12).optional(),
    rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(12)).max(50).optional(),
    chart: ResultPanelChartSchema.optional(),
    body: z.string().max(12_000).optional(),
    /** Mermaid source for kind=diagram. */
    source: z.string().max(8_000).optional(),
    /**
     * Self-contained HTML document for kind=mockup (and legacy wireframe).
     * Compact phone/desktop mock — inline CSS, no remote scripts.
     * Cap keeps tool payloads inside typical model context budgets.
     */
    html: z.string().max(48_000).optional(),
  })
  .superRefine((panel, ctx) => {
    if (panel.kind === 'table') {
      if (!panel.columns || panel.columns.length === 0) {
        ctx.addIssue({ code: 'custom', message: 'table requires columns', path: ['columns'] });
      }
      if (!panel.rows) {
        ctx.addIssue({ code: 'custom', message: 'table requires rows', path: ['rows'] });
      } else if (panel.columns) {
        const width = panel.columns.length;
        for (let i = 0; i < panel.rows.length; i++) {
          if (panel.rows[i]!.length !== width) {
            ctx.addIssue({
              code: 'custom',
              message: `row ${String(i)} width must match columns`,
              path: ['rows', i],
            });
          }
        }
      }
    }
    if (panel.kind === 'chart') {
      if (!panel.chart) {
        ctx.addIssue({ code: 'custom', message: 'chart requires chart payload', path: ['chart'] });
      } else if (panel.chart.labels.length !== panel.chart.values.length) {
        ctx.addIssue({
          code: 'custom',
          message: 'chart.labels and chart.values must match length',
          path: ['chart'],
        });
      }
    }
    if (panel.kind === 'markdown') {
      if (!panel.body || panel.body.trim() === '') {
        ctx.addIssue({ code: 'custom', message: 'markdown requires body', path: ['body'] });
      }
    }
    if (panel.kind === 'diagram') {
      if (!panel.source || panel.source.trim() === '') {
        ctx.addIssue({ code: 'custom', message: 'diagram requires source', path: ['source'] });
      }
    }
    if (panel.kind === 'mockup' || panel.kind === 'wireframe') {
      if (!panel.html || panel.html.trim() === '') {
        ctx.addIssue({
          code: 'custom',
          message: 'mockup/wireframe requires html',
          path: ['html'],
        });
      }
    }
  });

export type ResultPanel = z.infer<typeof ResultPanelSchema>;
export type ResultPanelKind = z.infer<typeof ResultPanelKindSchema>;
