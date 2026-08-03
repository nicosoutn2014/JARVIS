import type { StatsInsight, StatsMetric } from '@jarvis/contracts';
import type { CollectorContext, CollectorResult } from './types.js';
import { secretPresent } from '../secrets.js';
import { resolveImapAccounts, resolveImapHost } from './imap-accounts.js';
import {
  clusterMailTopics,
  fetchMailboxSince,
  type ImapFetchFn,
} from './imap-fetch.js';
import { boardTimezone, calendarWindowRange } from './mongo-windows.js';

/**
 * IMAP inbox stats across one or more mailboxes (STATS_IMAP_*).
 * Canonical window: calendar day (+ prior_day) in board TZ.
 */
export async function collectImap(
  ctx: CollectorContext,
  fetchFn: ImapFetchFn = fetchMailboxSince,
): Promise<CollectorResult> {
  const src = ctx.config.sources['imap'] ?? {};
  const prefix = typeof src.envPrefix === 'string' ? src.envPrefix : 'STATS_IMAP_';
  const hostKey = `${prefix}HOST`;

  const { host, port, tls } = resolveImapHost(ctx.secrets, src, prefix);
  const accounts = resolveImapAccounts(ctx.secrets, prefix);

  if (!host || accounts.length === 0) {
    const hasLegacy =
      secretPresent(ctx.secrets, hostKey) &&
      secretPresent(ctx.secrets, `${prefix}USER`) &&
      secretPresent(ctx.secrets, `${prefix}PASS`);
    return {
      source: 'imap',
      ok: false,
      error: 'missing_secret:STATS_IMAP_*',
      metrics: [],
      insights: [
        {
          key: 'imap.unconfigured',
          severity: 'warn',
          message: hasLegacy
            ? 'IMAP host/accounts incomplete.'
            : `Mail stats skipped — set ${hostKey} and USER/PASS (or ACCOUNTS JSON).`,
        },
      ],
    };
  }

  const folder =
    (typeof src.folder === 'string' && src.folder) ||
    ctx.secrets[`${prefix}FOLDER`] ||
    'INBOX';
  const tz = boardTimezone(ctx.config.timezone);
  const now = new Date();
  const dayRange = calendarWindowRange('day', now, tz);
  const priorRange = calendarWindowRange('prior_day', now, tz);

  const metrics: StatsMetric[] = [];
  const insights: StatsInsight[] = [];
  const errors: string[] = [];
  const allSubjects: string[] = [];
  let totalDay = 0;
  let totalPrior = 0;
  let totalUnread = 0;
  let anyOk = false;

  for (const account of accounts) {
    if (ctx.signal.aborted) break;
    const dayResult = await fetchFn({
      host,
      port,
      tls,
      account,
      folder,
      since: dayRange.start,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    const priorResult = await fetchFn({
      host,
      port,
      tls,
      account,
      folder,
      since: priorRange.start,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    const shortUser = account.user.split('@')[0] || account.user;
    if (dayResult.error && priorResult.error) {
      errors.push(`${account.user}:${dayResult.error}`);
      insights.push({
        key: `imap.error.${shortUser}`,
        severity: 'warn',
        message: `IMAP ${account.user}: ${dayResult.error.slice(0, 160)}`,
      });
      continue;
    }
    anyOk = true;
    const dayCount = dayResult.error ? 0 : dayResult.count;
    // prior_day ≈ messages since prior start minus today (SEARCH is >= since).
    const sincePriorCount = priorResult.error ? dayCount : priorResult.count;
    const priorCount = Math.max(0, sincePriorCount - dayCount);
    totalDay += dayCount;
    totalPrior += priorCount;
    allSubjects.push(...(dayResult.subjects ?? []));
    metrics.push({
      key: `mail.received.${shortUser}.day`,
      label: `Mail ${account.user} today`,
      valueNum: dayCount,
      window: 'day',
      source: 'imap',
    });

    // Unread (UNSEEN) — optional; fetchFn may ignore. Use SEARCH via extended fetch when available.
    if (typeof dayResult.unread === 'number') {
      totalUnread += dayResult.unread;
    }
  }

  metrics.push(
    {
      key: 'mail.received.day',
      label: 'Emails today',
      valueNum: totalDay,
      window: 'day',
      source: 'imap',
    },
    {
      key: 'mail.received.prior_day',
      label: 'Emails yesterday',
      valueNum: totalPrior,
      window: 'prior_day',
      source: 'imap',
    },
  );

  if (totalUnread > 0 || anyOk) {
    metrics.push({
      key: 'mail.unread.point',
      label: 'Unread mail',
      valueNum: totalUnread,
      window: 'point',
      source: 'imap',
    });
  }

  const topics = clusterMailTopics(allSubjects);
  if (totalDay > 0) {
    insights.push({
      key: 'imap.new_mail',
      severity: totalDay >= 20 ? 'alert' : 'ok',
      message: `${String(totalDay)} email(s) across ${String(accounts.length)} mailbox(es) today.`,
      data: {
        topics,
        subjects: allSubjects.slice(0, 12),
      },
    });
  } else if (anyOk) {
    insights.push({
      key: 'imap.quiet',
      severity: 'ok',
      message: 'No new mail today.',
      data: { topics: [] },
    });
  }

  return {
    source: 'imap',
    ok: anyOk,
    ...(errors.length > 0 ? { error: errors.join('; ') } : {}),
    metrics,
    insights,
  };
}
