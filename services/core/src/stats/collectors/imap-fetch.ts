import { ImapFlow } from 'imapflow';
import type { ImapAccount } from './imap-accounts.js';

export interface MailboxFetchResult {
  user: string;
  count: number;
  subjects: string[];
  /** UNSEEN count when available. */
  unread?: number;
  error?: string;
}

export type ImapFetchFn = (options: {
  host: string;
  port: number;
  tls: boolean;
  account: ImapAccount;
  folder: string;
  since: Date;
  signal?: AbortSignal;
  maxSubjects?: number;
}) => Promise<MailboxFetchResult>;

const FETCH_UID_CAP = 400;

/** Count INBOX messages with INTERNALDATE >= since; sample recent subjects. */
export const fetchMailboxSince: ImapFetchFn = async (options) => {
  const client = new ImapFlow({
    host: options.host,
    port: options.port,
    secure: options.tls,
    auth: { user: options.account.user, pass: options.account.pass },
    logger: false,
    emitLogs: false,
  });

  try {
    if (options.signal?.aborted) throw new Error('cancelled');
    await client.connect();
    const lock = await client.getMailboxLock(options.folder);
    try {
      let unread = 0;
      try {
        const unseen = await client.search({ seen: false }, { uid: true });
        unread = Array.isArray(unseen) ? unseen.length : 0;
      } catch {
        unread = 0;
      }

      const searched = await client.search({ since: options.since }, { uid: true });
      if (!Array.isArray(searched) || searched.length === 0) {
        return { user: options.account.user, count: 0, subjects: [], unread };
      }

      const sinceMs = options.since.getTime();
      const maxSubjects = options.maxSubjects ?? 8;
      const newestFirst = [...searched].sort((a, b) => b - a);
      const toFetch = newestFirst.slice(0, FETCH_UID_CAP);
      const subjects: string[] = [];
      let count = 0;

      for await (const msg of client.fetch(
        toFetch,
        { uid: true, internalDate: true, envelope: true },
        { uid: true },
      )) {
        const internal = msg.internalDate ? new Date(msg.internalDate).getTime() : NaN;
        if (!Number.isFinite(internal) || internal < sinceMs) continue;
        count += 1;
        if (subjects.length < maxSubjects) {
          const subj = msg.envelope?.subject?.trim();
          if (subj) subjects.push(subj.slice(0, 120));
        }
      }

      // If we hit the cap, keep SEARCH size as a lower-bound floor when SINCE day matches.
      if (newestFirst.length > FETCH_UID_CAP && count >= toFetch.length * 0.9) {
        count = Math.max(count, newestFirst.length);
      }

      return { user: options.account.user, count, subjects, unread };
    } finally {
      lock.release();
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'imap_failed';
    return {
      user: options.account.user,
      count: 0,
      subjects: [],
      error: message,
    };
  } finally {
    try {
      await client.logout();
    } catch {
      client.close();
    }
  }
};

/** Bucket subjects into coarse topic labels for the brief. */
export function clusterMailTopics(subjects: string[]): string[] {
  const buckets = new Map<string, number>();
  for (const raw of subjects) {
    const s = raw.toLowerCase();
    let topic = 'other';
    if (/(pago|payment|mercadopago|stripe|factura|invoice)/.test(s)) topic = 'payments';
    else if (/(soporte|support|ayuda|help|reclamo)/.test(s)) topic = 'support';
    else if (/(booking|reserva|chef)/.test(s)) topic = 'bookings';
    else if (/(error|fail|alerta|alert|sentry)/.test(s)) topic = 'alerts';
    else if (/(newsletter|promo|marketing|unsubscribe)/.test(s)) topic = 'marketing';
    buckets.set(topic, (buckets.get(topic) ?? 0) + 1);
  }
  return [...buckets.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k}:${String(n)}`);
}
