import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import {
  buildSpokenOutline,
  formatAutonomySpoken,
  formatBoardSpoken,
} from '../autonomy/brief-speak.js';
import { localClockParts } from '../autonomy/quiet-hours.js';
import type { RegisteredTool } from './types.js';
import { emitResultPanelEvent } from './present-result.js';
import { shouldCollectForRefresh } from '../stats/freshness.js';

export const OpsBriefInputSchema = z.object({
  /** true = wake/schedule (anti-spam); false = user asked explicitly. */
  unsolicited: z.boolean().default(false),
  /**
   * Force collectors. Prefer false — “pull up / brief me” should read the
   * latest snapshot. Soft-ignored when a snapshot is fresher than ~10 min.
   */
  refresh: z.boolean().default(false),
  /** Emit stats HUD brief cards. */
  emitHud: z.boolean().default(true),
});

export const OpsBriefOutputSchema = z.object({
  ok: z.boolean(),
  skipped: z.boolean().optional(),
  skipReason: z.string().optional(),
  boardLines: z.array(z.string()).default([]),
  autonomyLines: z.array(z.string()).default([]),
  autonomySpoken: z.string(),
  unreadCount: z.number().int().nonnegative().optional(),
  offerMailPreview: z.boolean(),
  spokenOutline: z.string(),
});

export const opsBriefDeclaration: ToolDeclaration = {
  name: 'ops_brief',
  description:
    'Ops briefing ritual: board slice + autonomous ledger (“while you were away”) + optional unread mail offer. ' +
    'Call on “brief me” / “pull up the stats” / morning brief without asking yes/no. ' +
    'Prefer refresh=false — reads the latest snapshot (background job may already have collected). ' +
    'refresh=true only when the user says refresh/now/update or the snapshot is missing/stale. Sets HUD + marks ledger briefed.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 120_000,
  maxOutputBytes: 24_000,
};

export const opsBriefTool: RegisteredTool<typeof OpsBriefInputSchema, typeof OpsBriefOutputSchema> =
  {
    declaration: opsBriefDeclaration,
    inputSchema: OpsBriefInputSchema,
    outputSchema: OpsBriefOutputSchema,
    async execute(input, ctx) {
      const stats = ctx.store.stats;
      const auto = ctx.store.autonomy;
      if (!stats?.store) {
        return {
          ok: false,
          boardLines: [],
          autonomyLines: [],
          autonomySpoken: 'Nothing autonomous since last brief.',
          offerMailPreview: false,
          spokenOutline: 'Stats unavailable — mount a project with stats first.',
        };
      }

      if (input.unsolicited && auto && !auto.canUnsolicitedBriefNow()) {
        return {
          ok: true,
          skipped: true,
          skipReason: 'anti_spam_window',
          boardLines: [],
          autonomyLines: [],
          autonomySpoken: 'Nothing autonomous since last brief.',
          offerMailPreview: false,
          spokenOutline: 'Skipped unsolicited brief (recently briefed; no P0 override).',
        };
      }

      // Prefer the latest snapshot. Collect only when missing, or when
      // refresh/unsolicited asks and the snapshot is older than the fresh window
      // (avoids re-running collectors right after the background job).
      let view = stats.getView();
      const wantsRefresh = input.refresh || input.unsolicited;
      if (!view || (wantsRefresh && shouldCollectForRefresh(view.collectedAt))) {
        await stats.collectNow();
        view = stats.getView();
      }

      const boardLines = view ? formatBoardSpoken(view, 3) : [];
      const unbriefed = auto?.listUnbriefed() ?? [];
      const autonomy = formatAutonomySpoken(unbriefed);

      const unreadMetric = view?.metrics?.find((m) => m.key === 'mail.unread.point');
      const unreadCount =
        typeof unreadMetric?.valueNum === 'number' ? unreadMetric.valueNum : undefined;
      const offerMailPreview = (unreadCount ?? 0) > 0;

      if (input.emitHud) {
        stats.markBriefed();
        stats.emitBriefHud();
        // Clear dig-in Result dock so brief cards are not competing with an old table.
        ctx.store.clearSessionResultPanels();
        emitResultPanelEvent(ctx, { type: 'result.panel.clear' });
      }
      if (auto) {
        auto.emitHud(autonomy.hudLines);
        await auto.markBriefed();
        if (input.unsolicited) await auto.noteUnsolicitedBrief();
      }

      await auto?.store?.append({
        kind: 'ops.brief',
        summary: input.unsolicited ? 'Unsolicited ops brief delivered' : 'Ops brief delivered',
        ...(auto?.config?.dryRun !== undefined ? { dryRun: auto.config.dryRun } : {}),
      });
      // Mark the ops.brief entry itself so it doesn't reappear as "away" work.
      await auto?.markBriefed();

      const tz = auto?.statsConfig?.timezone ?? 'America/Argentina/Buenos_Aires';
      const hourLocal = localClockParts(tz).hour;

      return {
        ok: true,
        boardLines,
        autonomyLines: autonomy.hudLines,
        autonomySpoken: autonomy.spoken,
        ...(unreadCount !== undefined ? { unreadCount } : {}),
        offerMailPreview,
        spokenOutline: buildSpokenOutline({
          unsolicited: input.unsolicited,
          hourLocal,
          boardLines,
          autonomySpoken: autonomy.spoken,
          ...(unreadCount !== undefined ? { unreadCount } : {}),
          offerMailPreview,
        }),
      };
    },
  };
