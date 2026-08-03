import type { CollectorContext, CollectorResult } from './types.js';
import { boardTimezone, calendarWindowRange } from './mongo-windows.js';
import { listUnresolvedIssues, resolveSentryApiConfig } from './sentry-api.js';

/**
 * Sentry issue counts for calendar day (+ open unresolved) via REST.
 */
export async function collectSentry(ctx: CollectorContext): Promise<CollectorResult> {
  const resolved = resolveSentryApiConfig(ctx.config, ctx.secrets);
  if (!resolved.ok) {
    const key =
      resolved.error.startsWith('missing_secret') ? 'sentry.unconfigured' : 'sentry.config';
    return {
      source: 'sentry',
      ok: false,
      error: resolved.error,
      metrics: [],
      insights: [
        {
          key,
          severity: 'warn',
          message:
            key === 'sentry.unconfigured'
              ? `Sentry skipped — set token in Jarvis secrets env.`
              : 'Sentry needs org + projectId (see stats.json / secrets).',
        },
      ],
    };
  }

  const tz = boardTimezone(ctx.config.timezone);
  const now = new Date();
  const dayRange = calendarWindowRange('day', now, tz);
  const priorRange = calendarWindowRange('prior_day', now, tz);

  try {
    if (ctx.signal.aborted) throw new Error('cancelled');
    const list = await listUnresolvedIssues(resolved.api, ctx.signal);
    let newDay = 0;
    let newPrior = 0;
    for (const item of list) {
      const ms = Date.parse(item.firstSeen);
      if (!Number.isFinite(ms)) continue;
      if (ms >= dayRange.start.getTime() && ms < dayRange.end.getTime()) newDay += 1;
      else if (ms >= priorRange.start.getTime() && ms < priorRange.end.getTime()) newPrior += 1;
    }
    const unresolved = list.length;
    const insights =
      newDay > 0
        ? [
            {
              key: 'sentry.new_errors',
              severity: 'alert' as const,
              message: `${String(newDay)} new unresolved Sentry issues today.`,
            },
          ]
        : [];

    return {
      source: 'sentry',
      ok: true,
      metrics: [
        {
          key: 'sentry.errors.new.day',
          label: 'New Sentry issues today',
          valueNum: newDay,
          window: 'day',
          source: 'sentry',
        },
        {
          key: 'sentry.errors.new.prior_day',
          label: 'New Sentry issues yesterday',
          valueNum: newPrior,
          window: 'prior_day',
          source: 'sentry',
        },
        {
          key: 'sentry.errors.new',
          label: 'New Sentry issues today',
          valueNum: newDay,
          window: 'day',
          source: 'sentry',
        },
        {
          key: 'sentry.errors.open',
          label: 'Open unresolved Sentry issues',
          valueNum: unresolved,
          window: 'point',
          source: 'sentry',
        },
        {
          key: 'sentry.errors.unresolved',
          label: 'Unresolved Sentry issues',
          valueNum: unresolved,
          window: 'point',
          source: 'sentry',
        },
      ],
      insights,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'sentry_fetch_failed';
    return {
      source: 'sentry',
      ok: false,
      error: message,
      metrics: [],
      insights: [
        {
          key: 'sentry.error',
          severity: 'warn',
          message: `Sentry collect failed: ${message}`,
        },
      ],
    };
  }
}
