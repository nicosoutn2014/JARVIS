import type { ImapAccount } from '../stats/collectors/imap-accounts.js';

/**
 * Natural-language aliases → substrings to match against IMAP `user`.
 * “support account” must hit `soporte@…`, not TEXT search for “support”.
 */
const ALIAS_GROUPS: readonly (readonly string[])[] = [
  ['soporte', 'support', 'ayuda', 'help', 'customer support', 'reclamo', 'reclamos'],
  ['info', 'información', 'informacion', 'information'],
];

/** True when the whole string is only naming a mailbox (not a person/topic). */
export function isMailboxOnlyToken(raw: string): boolean {
  const t = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (t === '') return false;
  for (const group of ALIAS_GROUPS) {
    if (group.some((a) => a === t)) return true;
  }
  return /^(the\s+)?(support|soporte|info)\s+(account|inbox|mailbox|mail|email)$/i.test(t);
}

/** Expand a user/model account filter into match needles. */
export function mailboxMatchNeedles(filter: string): string[] {
  const t = filter.trim().toLowerCase().replace(/\s+/g, ' ');
  if (t === '') return [];
  const needles = new Set<string>([t]);
  // Bare local-part / alias
  for (const group of ALIAS_GROUPS) {
    if (group.some((a) => t === a || t.includes(a) || a.includes(t))) {
      for (const a of group) needles.add(a);
    }
  }
  // Email-shaped: keep local part
  const at = t.indexOf('@');
  if (at > 0) needles.add(t.slice(0, at));
  return [...needles];
}

/**
 * Pick IMAP accounts for a filter. Unknown filter → empty (caller should error),
 * never silently fall back to every mailbox.
 */
export function pickImapAccounts(
  accounts: readonly ImapAccount[],
  filter: string | undefined,
): ImapAccount[] {
  if (!filter || !filter.trim()) return [...accounts];
  const needles = mailboxMatchNeedles(filter);
  return accounts.filter((a) => {
    const user = a.user.toLowerCase();
    const local = user.split('@')[0] ?? user;
    return needles.some((n) => user.includes(n) || local === n || local.includes(n));
  });
}

/**
 * Drop query terms that only name the mailbox — those belong in `account`.
 * Keeps person/topic tokens (e.g. “Agustin”).
 */
export function sanitizeMailSearchQuery(query: string | undefined): string | undefined {
  if (!query || !query.trim()) return undefined;
  let q = query.trim().replace(/\s+/g, ' ');
  if (isMailboxOnlyToken(q)) return undefined;
  q = q
    .replace(
      /\b(to|for|en|al|a|de)\s+(the\s+)?(support|soporte|info|ayuda|help)(\s+(account|inbox|mailbox|mail|email))?\b/gi,
      ' ',
    )
    .replace(/\b(support|soporte|info)\s+(account|inbox|mailbox)\b/gi, ' ')
    // Trailing/leading bare mailbox token: "Agustin soporte" → "Agustin"
    .replace(/\b(support|soporte|info|ayuda|help)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (q === '' || isMailboxOnlyToken(q)) return undefined;
  return q;
}

export function formatAvailableMailboxes(accounts: readonly ImapAccount[]): string {
  if (accounts.length === 0) return '(none configured)';
  return accounts.map((a) => a.user).join(', ');
}
