import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import {
  StatsCardKindSchema,
  StatsConceptIdSchema,
  StatsSnapshotViewSchema,
} from '@jarvis/contracts';
import type { RegisteredTool } from './types.js';
import { filterConceptView } from '../stats/concepts.js';
import { viewFromStore } from '../stats/collect.js';
import { buildConceptCards, conceptFocusCardId } from '../stats/concept-cards.js';
import {
  hydrateCardFromMetric,
  hydrateCardsFromKeys,
} from '../stats/hydrate-card.js';
import { shouldCollectForRefresh } from '../stats/freshness.js';

export const StatsSnapshotInputSchema = z.object({
  refresh: z.boolean().default(false),
});

export const statsSnapshotDeclaration: ToolDeclaration = {
  name: 'stats_snapshot',
  description:
    'Read the latest collected project stats (metrics, concepts, comparisons, HUD cards). ' +
    'Prefer refresh=false after a recent background collect. refresh=true only when missing/stale ' +
    'or the user asks to refresh — ignored when the snapshot is fresher than ~10 min. ' +
    'Does not need a collect for versus/deltas — those come from SQLite.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 120_000,
  maxOutputBytes: 64_000,
};

export const statsSnapshotTool: RegisteredTool<
  typeof StatsSnapshotInputSchema,
  typeof StatsSnapshotViewSchema
> = {
  declaration: statsSnapshotDeclaration,
  inputSchema: StatsSnapshotInputSchema,
  outputSchema: StatsSnapshotViewSchema,
  async execute(input, ctx) {
    const stats = ctx.store.stats;
    if (!stats?.store) {
      throw new Error('stats_unavailable: mount a project with stats enabled');
    }
    let view = stats.getView();
    if (!view || (input.refresh && shouldCollectForRefresh(view.collectedAt))) {
      await stats.collectNow();
      view = stats.getView();
    }
    if (!view) throw new Error('stats_empty: collect produced no snapshot');
    return StatsSnapshotViewSchema.parse(view);
  },
};

export const StatsMarkBriefedInputSchema = z.object({});

export const StatsMarkBriefedOutputSchema = z.object({
  lastBriefedAt: z.string(),
  ok: z.boolean(),
});

export const statsMarkBriefedDeclaration: ToolDeclaration = {
  name: 'stats_mark_briefed',
  description:
    'Mark that the user was just briefed on stats and emit HUD cards. Does NOT change metric windows (board uses calendar day/week/month).',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 5_000,
  maxOutputBytes: 2_000,
};

export const statsMarkBriefedTool: RegisteredTool<
  typeof StatsMarkBriefedInputSchema,
  typeof StatsMarkBriefedOutputSchema
> = {
  declaration: statsMarkBriefedDeclaration,
  inputSchema: StatsMarkBriefedInputSchema,
  outputSchema: StatsMarkBriefedOutputSchema,
  async execute(_input, ctx) {
    const stats = ctx.store.stats;
    if (!stats?.store) throw new Error('stats_unavailable');
    const view = stats.markBriefed();
    stats.emitBriefHud();
    return {
      lastBriefedAt: view?.lastBriefedAt ?? new Date().toISOString(),
      ok: true,
    };
  },
};

export const StatsCollectInputSchema = z.object({});

export const statsCollectDeclaration: ToolDeclaration = {
  name: 'stats_collect',
  description: 'Run project stats collectors now (mongo/sentry/stores/imap/heartbeat).',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 180_000,
  maxOutputBytes: 64_000,
};

export const statsCollectTool: RegisteredTool<
  typeof StatsCollectInputSchema,
  typeof StatsSnapshotViewSchema
> = {
  declaration: statsCollectDeclaration,
  inputSchema: StatsCollectInputSchema,
  outputSchema: StatsSnapshotViewSchema,
  async execute(_input, ctx) {
    const stats = ctx.store.stats;
    if (!stats?.store) throw new Error('stats_unavailable');
    await stats.collectNow();
    const view = stats.getView();
    if (!view) throw new Error('stats_empty');
    return StatsSnapshotViewSchema.parse(view);
  },
};

export const StatsConceptInputSchema = z.object({
  concept: StatsConceptIdSchema,
});

export const StatsConceptOutputSchema = z.object({
  concept: z
    .object({
      id: StatsConceptIdSchema,
      title: z.string(),
      headlineMetricKey: z.string(),
      detailMetricKeys: z.array(z.string()),
      alert: z.boolean(),
    })
    .optional(),
  metrics: StatsSnapshotViewSchema.shape.metrics,
  insights: StatsSnapshotViewSchema.shape.insights,
  comparisons: StatsSnapshotViewSchema.shape.comparisons,
  collectedAt: z.string().optional(),
});

export const statsConceptDeclaration: ToolDeclaration = {
  name: 'stats_concept',
  description:
    'Expand one board concept (bookings, revenue, payments, reliability, support, stores) from the latest snapshot. Never runs collectors — use after stats_snapshot when the user asks to dig into a topic.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: 48_000,
};

export const statsConceptTool: RegisteredTool<
  typeof StatsConceptInputSchema,
  typeof StatsConceptOutputSchema
> = {
  declaration: statsConceptDeclaration,
  inputSchema: StatsConceptInputSchema,
  outputSchema: StatsConceptOutputSchema,
  async execute(input, ctx) {
    const stats = ctx.store.stats;
    if (!stats?.store) throw new Error('stats_unavailable: mount a project with stats enabled');
    const view = viewFromStore(stats.store) ?? stats.getView();
    if (!view) throw new Error('stats_empty: collect a snapshot first');
    const filtered = filterConceptView({
      conceptId: input.concept,
      metrics: view.metrics,
      insights: view.insights,
      comparisons: view.comparisons,
      concepts: view.concepts,
    });
    return StatsConceptOutputSchema.parse({
      ...(filtered.concept ? { concept: filtered.concept } : {}),
      metrics: filtered.metrics,
      insights: filtered.insights,
      comparisons: filtered.comparisons,
      collectedAt: view.collectedAt,
    });
  },
};

const HudCardSpecSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().min(1).max(80),
  metricKey: z.string().min(1).max(120).optional(),
  kind: StatsCardKindSchema.optional(),
  subtitle: z.string().max(160).optional(),
});

export const StatsHudInputSchema = z.object({
  action: z.enum(['brief', 'concept', 'show', 'focus', 'clear']),
  concept: StatsConceptIdSchema.optional(),
  focusCardId: z.string().min(1).max(80).optional(),
  cards: z.array(HudCardSpecSchema).max(8).optional(),
  metricKeys: z.array(z.string().min(1).max(120)).max(8).optional(),
});

export const StatsHudOutputSchema = z.object({
  ok: z.boolean(),
  action: z.enum(['brief', 'concept', 'show', 'focus', 'clear']),
  emitted: z.number().int().nonnegative(),
  focusCardId: z.string().optional(),
  cardIds: z.array(z.string()).default([]),
});

export const statsHudDeclaration: ToolDeclaration = {
  name: 'stats_hud',
  description:
    'Drive the cinematic stats HUD. brief = clear + default cards; concept = additive concept pack + focus; show = additive cards from metricKeys/cards (server fills values from snapshot); focus = enlarge one card; clear = empty HUD. Compose visuals from real metrics — never invent numbers.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 15_000,
  maxOutputBytes: 8_000,
};

export const statsHudTool: RegisteredTool<
  typeof StatsHudInputSchema,
  typeof StatsHudOutputSchema
> = {
  declaration: statsHudDeclaration,
  inputSchema: StatsHudInputSchema,
  outputSchema: StatsHudOutputSchema,
  async execute(input, ctx) {
    const stats = ctx.store.stats;
    if (!stats?.store) throw new Error('stats_unavailable: mount a project with stats enabled');

    if (input.action === 'clear') {
      stats.emitHudClear();
      return StatsHudOutputSchema.parse({
        ok: true,
        action: 'clear',
        emitted: 0,
        cardIds: [],
      });
    }

    if (input.action === 'brief') {
      const view = stats.markBriefed();
      stats.emitBriefHud();
      const ids = view?.cards.map((c) => c.id) ?? [];
      return StatsHudOutputSchema.parse({
        ok: true,
        action: 'brief',
        emitted: ids.length,
        cardIds: ids,
      });
    }

    if (input.action === 'focus') {
      const cardId = input.focusCardId;
      if (!cardId) throw new Error('stats_hud_focus_requires_focusCardId');
      stats.emitHudFocus(cardId);
      return StatsHudOutputSchema.parse({
        ok: true,
        action: 'focus',
        emitted: 0,
        focusCardId: cardId,
        cardIds: [],
      });
    }

    const view = viewFromStore(stats.store) ?? stats.getView();
    if (!view) throw new Error('stats_empty: collect a snapshot first');

    if (input.action === 'concept') {
      if (!input.concept) throw new Error('stats_hud_concept_requires_concept');
      const cards = buildConceptCards({
        conceptId: input.concept,
        metrics: view.metrics,
        comparisons: view.comparisons,
        ...(stats.store ? { store: stats.store } : {}),
      });
      if (cards.length === 0) {
        throw new Error(`stats_hud_concept_empty:${input.concept}`);
      }
      const focus =
        input.focusCardId ?? conceptFocusCardId(input.concept, cards) ?? cards[0]!.id;
      stats.emitHudCards(cards, focus);
      return StatsHudOutputSchema.parse({
        ok: true,
        action: 'concept',
        emitted: cards.length,
        focusCardId: focus,
        cardIds: cards.map((c) => c.id),
      });
    }

    // show
    const hydrated = [];
    const store = stats.store;
    if (input.metricKeys && input.metricKeys.length > 0) {
      hydrated.push(
        ...hydrateCardsFromKeys({
          keys: input.metricKeys,
          metrics: view.metrics,
          comparisons: view.comparisons,
          ...(store ? { store } : {}),
        }),
      );
    }
    if (input.cards && input.cards.length > 0) {
      for (const [i, spec] of input.cards.entries()) {
        const card = hydrateCardFromMetric({
          spec: {
            id: spec.id,
            title: spec.title,
            ...(spec.metricKey ? { metricKey: spec.metricKey } : {}),
            ...(spec.kind ? { kind: spec.kind } : {}),
            ...(spec.subtitle ? { subtitle: spec.subtitle } : {}),
          },
          metrics: view.metrics,
          comparisons: view.comparisons,
          ...(store ? { store } : {}),
          order: i,
        });
        if (!card) {
          throw new Error(
            `stats_hud_unknown_metric:${spec.metricKey ?? spec.id}`,
          );
        }
        hydrated.push(card);
      }
    }
    // Dedupe by id, keep last
    const byId = new Map(hydrated.map((c) => [c.id, c]));
    const cards = [...byId.values()].slice(0, 8);
    if (cards.length === 0) {
      throw new Error('stats_hud_show_requires_cards_or_metricKeys');
    }
    const focus = input.focusCardId ?? cards[0]!.id;
    stats.emitHudCards(cards, focus);
    return StatsHudOutputSchema.parse({
      ok: true,
      action: 'show',
      emitted: cards.length,
      focusCardId: focus,
      cardIds: cards.map((c) => c.id),
    });
  },
};
