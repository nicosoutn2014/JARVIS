export interface ImapAccount {
  user: string;
  pass: string;
}

/**
 * Resolve mailboxes from STATS_IMAP_ACCOUNTS JSON, or USER/PASS + USER_2/PASS_2…
 */
export function resolveImapAccounts(
  secrets: Record<string, string>,
  prefix = 'STATS_IMAP_',
): ImapAccount[] {
  const raw = secrets[`${prefix}ACCOUNTS`]?.trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const out: ImapAccount[] = [];
        for (const item of parsed) {
          if (!item || typeof item !== 'object') continue;
          const user = Reflect.get(item, 'user');
          const pass = Reflect.get(item, 'pass');
          if (typeof user === 'string' && user && typeof pass === 'string' && pass) {
            out.push({ user, pass });
          }
        }
        if (out.length > 0) return out;
      }
    } catch {
      // fall through to numbered keys
    }
  }

  const out: ImapAccount[] = [];
  const primaryUser = secrets[`${prefix}USER`];
  const primaryPass = secrets[`${prefix}PASS`];
  if (primaryUser && primaryPass) {
    out.push({ user: primaryUser, pass: primaryPass });
  }
  for (let i = 2; i <= 8; i += 1) {
    const user = secrets[`${prefix}USER_${String(i)}`];
    const pass = secrets[`${prefix}PASS_${String(i)}`];
    if (user && pass) out.push({ user, pass });
  }
  return out;
}

export function resolveImapHost(
  secrets: Record<string, string>,
  src: Record<string, unknown>,
  prefix = 'STATS_IMAP_',
): { host: string; port: number; tls: boolean } {
  const host =
    (typeof src.host === 'string' && src.host) ||
    secrets[`${prefix}HOST`] ||
    '';
  const portRaw =
    (typeof src.port === 'number' && src.port) ||
    Number(secrets[`${prefix}PORT`] ?? 993);
  const port = Number.isFinite(portRaw) && portRaw > 0 ? Number(portRaw) : 993;
  const tlsFlag = secrets[`${prefix}TLS`];
  const tls = tlsFlag === undefined || tlsFlag === '' || tlsFlag === '1' || tlsFlag === 'true';
  return { host, port, tls };
}
