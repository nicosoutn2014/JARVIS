import { z } from 'zod';
import {
  AutonomyEntrySchema,
  type ToolDeclaration,
} from '@jarvis/contracts';
import type { RegisteredTool } from './types.js';
import { loadProjectStatsConfig } from '../stats/config.js';
import { loadProjectSecrets } from '../stats/secrets.js';
import {
  classifyIssues,
  getIssueDetail,
  listUnresolvedIssues,
  resolveSentryApiConfig,
  updateIssueStatus,
} from '../stats/collectors/sentry-api.js';

export const AutonomyLedgerInputSchema = z.object({
  action: z.enum(['unbriefed', 'recent', 'mark_briefed']).default('unbriefed'),
  ids: z.array(z.string().uuid()).max(40).optional(),
});

export const AutonomyLedgerOutputSchema = z.object({
  ok: z.boolean(),
  entries: z.array(AutonomyEntrySchema).default([]),
  marked: z.number().int().nonnegative().optional(),
  spokenHint: z.string().optional(),
});

export const autonomyLedgerDeclaration: ToolDeclaration = {
  name: 'autonomy_ledger',
  description:
    'Read or mark autonomous Tech Lead ledger entries (“while you were away”). Only claim facts present here. unbriefed → narrate; mark_briefed after ops_brief.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: 32_000,
};

export const autonomyLedgerTool: RegisteredTool<
  typeof AutonomyLedgerInputSchema,
  typeof AutonomyLedgerOutputSchema
> = {
  declaration: autonomyLedgerDeclaration,
  inputSchema: AutonomyLedgerInputSchema,
  outputSchema: AutonomyLedgerOutputSchema,
  async execute(input, ctx) {
    const auto = ctx.store.autonomy;
    if (!auto?.store) {
      return {
        ok: false,
        entries: [],
        spokenHint: 'Nothing autonomous since last brief (autonomy store unavailable).',
      };
    }
    if (input.action === 'mark_briefed') {
      const marked = await auto.markBriefed(input.ids);
      return { ok: true, entries: [], marked };
    }
    const entries =
      input.action === 'recent' ? auto.store.listRecent(20) : auto.listUnbriefed();
    const spokenHint =
      entries.length === 0
        ? 'Nothing autonomous since last brief.'
        : entries
            .slice(0, 4)
            .map((e) => e.summary)
            .join(' ');
    return { ok: true, entries, spokenHint };
  },
};

export const SentryIssuesInputSchema = z.object({
  action: z.enum(['list', 'classify', 'get', 'resolve', 'reopen']),
  /** Numeric id or shortId (e.g. REACT-NATIVE-2R). Required for get/resolve/reopen. */
  issueId: z.string().min(1).max(64).optional(),
  limit: z.number().int().min(1).max(50).default(20),
});

const SentryFrameSchema = z.object({
  filename: z.string().optional(),
  function: z.string().optional(),
  lineno: z.number().optional(),
  colno: z.number().optional(),
  inApp: z.boolean().optional(),
  contextLine: z.string().optional(),
});

export const SentryIssuesOutputSchema = z.object({
  ok: z.boolean(),
  dryRun: z.boolean().optional(),
  issues: z
    .array(
      z.object({
        id: z.string(),
        shortId: z.string(),
        title: z.string(),
        severity: z.enum(['P0', 'P1', 'P2', 'noise']).optional(),
        reason: z.string().optional(),
        proposeResolve: z.boolean().optional(),
        userCount: z.number().optional(),
        level: z.string().optional(),
        culprit: z.string().optional(),
        count: z.number().optional(),
        permalink: z.string().optional(),
      }),
    )
    .default([]),
  detail: z
    .object({
      spokenHint: z.string(),
      environment: z.string().optional(),
      release: z.string().optional(),
      eventId: z.string().optional(),
      topFrames: z.array(SentryFrameSchema).default([]),
      tags: z
        .array(z.object({ key: z.string(), value: z.string() }))
        .default([]),
    })
    .optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});

export const sentryIssuesDeclaration: ToolDeclaration = {
  name: 'sentry_issues',
  description:
    'Sentry REST (production): list/classify unresolved issues; get issue detail + latest event/stack; resolve/reopen under autonomy policy. Prefer get for dig-ins (issueId = shortId or numeric). No MCP. When dryRun or sentryResolve=false, resolve becomes a ledger proposal only.',
  requiredLevel: 1,
  reversible: false,
  timeoutMs: 60_000,
  maxOutputBytes: 64_000,
};

export const sentryIssuesTool: RegisteredTool<
  typeof SentryIssuesInputSchema,
  typeof SentryIssuesOutputSchema
> = {
  declaration: sentryIssuesDeclaration,
  inputSchema: SentryIssuesInputSchema,
  outputSchema: SentryIssuesOutputSchema,
  async execute(input, ctx) {
    if (!ctx.project) throw new Error('project_required');
    const config = await loadProjectStatsConfig(ctx.project.rootPath);
    if (!config) {
      return { ok: false, issues: [], error: 'stats_config_missing' };
    }
    const secrets = await loadProjectSecrets(ctx.project.rootPath);
    const apiCfg = resolveSentryApiConfig(config, secrets);
    if (!apiCfg.ok) {
      return { ok: false, issues: [], error: apiCfg.error };
    }
    const autonomy = config.autonomy;
    const dryRun = autonomy.dryRun || !autonomy.sentryResolve;

    if (input.action === 'list' || input.action === 'classify') {
      const list = await listUnresolvedIssues(apiCfg.api, ctx.signal);
      const classified = classifyIssues(list).slice(0, input.limit);
      if (input.action === 'classify' && ctx.store.autonomy?.store) {
        await ctx.store.autonomy.store.append({
          kind: 'sentry.classify',
          dryRun: autonomy.dryRun,
          summary: `Manual classify: ${String(classified.length)} issues` +
            (classified.some((c) => c.severity === 'P0')
              ? ` · P0: ${classified
                  .filter((c) => c.severity === 'P0')
                  .map((c) => c.issue.shortId)
                  .slice(0, 3)
                  .join(', ')}`
              : ''),
        });
      }
      return {
        ok: true,
        dryRun: autonomy.dryRun,
        issues: classified.map((c) => ({
          id: c.issue.id,
          shortId: c.issue.shortId,
          title: c.issue.title,
          severity: c.severity,
          reason: c.reason,
          proposeResolve: c.proposeResolve,
          userCount: c.issue.userCount,
          level: c.issue.level,
          culprit: c.issue.culprit,
          count: c.issue.count,
          permalink: c.issue.permalink,
        })),
      };
    }

    if (!input.issueId) {
      return { ok: false, issues: [], error: 'issueId_required' };
    }

    if (input.action === 'get') {
      const detail = await getIssueDetail(apiCfg.api, input.issueId, ctx.signal);
      if (!detail) {
        return { ok: false, issues: [], error: 'issue_not_found' };
      }
      return {
        ok: true,
        dryRun: autonomy.dryRun,
        issues: [
          {
            id: detail.issue.id,
            shortId: detail.issue.shortId,
            title: detail.issue.title,
            userCount: detail.issue.userCount,
            level: detail.issue.level,
            culprit: detail.issue.culprit,
            count: detail.issue.count,
            permalink: detail.issue.permalink,
          },
        ],
        detail: {
          spokenHint: detail.spokenHint,
          ...(detail.event?.environment !== undefined
            ? { environment: detail.event.environment }
            : {}),
          ...(detail.event?.release !== undefined ? { release: detail.event.release } : {}),
          ...(detail.event?.eventId !== undefined ? { eventId: detail.event.eventId } : {}),
          topFrames: detail.event?.topFrames ?? [],
          tags: detail.event?.tags ?? [],
        },
        message: detail.spokenHint,
      };
    }

    if (input.action === 'resolve') {
      if (dryRun) {
        await ctx.store.autonomy?.store?.append({
          kind: 'sentry.resolve.proposed',
          dryRun: true,
          summary: `Propose resolve issue ${input.issueId} (dry-run / resolve disabled)`,
          refs: { sentryIssueId: input.issueId },
        });
        return {
          ok: true,
          dryRun: true,
          issues: [],
          message: 'Dry-run: resolve proposed in autonomy ledger; Sentry unchanged.',
        };
      }
      await updateIssueStatus(apiCfg.api, input.issueId, 'resolved', ctx.signal);
      await ctx.store.autonomy?.store?.append({
        kind: 'sentry.resolve',
        dryRun: false,
        summary: `Resolved Sentry issue ${input.issueId}`,
        refs: { sentryIssueId: input.issueId },
      });
      ctx.store.appendAudit({
        sessionId: ctx.sessionId,
        actor: 'jarvis',
        category: 'tool',
        summary: `Sentry resolve ${input.issueId}`,
      });
      return { ok: true, dryRun: false, issues: [], message: 'resolved' };
    }

    // reopen — allowed even in dryRun=false path; always mutates when not dryRun master
    if (autonomy.dryRun) {
      return {
        ok: false,
        dryRun: true,
        issues: [],
        error: 'dry_run: reopen disabled (set autonomy.dryRun=false)',
      };
    }
    await updateIssueStatus(apiCfg.api, input.issueId, 'unresolved', ctx.signal);
    await ctx.store.autonomy?.store?.append({
      kind: 'sentry.reopen',
      dryRun: false,
      summary: `Reopened Sentry issue ${input.issueId}`,
      refs: { sentryIssueId: input.issueId },
    });
    return { ok: true, dryRun: false, issues: [], message: 'reopened' };
  },
};
