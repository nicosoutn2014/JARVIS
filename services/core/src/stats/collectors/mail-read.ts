import { ImapFlow } from 'imapflow';
import type { ImapAccount } from './imap-accounts.js';

export type MailHeader = {
  uid: number;
  account: string;
  folder: string;
  subject: string;
  from: string;
  date: string;
  unseen: boolean;
};

export type MailMessage = MailHeader & {
  bodyText: string;
  truncated: boolean;
  /** RFC Message-ID when present (for In-Reply-To). */
  messageId?: string;
  /** Best address to reply to (Reply-To or From). */
  replyToEmail?: string;
};

/** Extract bare email from `Name <addr@x>` or raw addr. */
export function extractEmailAddress(raw: string): string | undefined {
  const angle = raw.match(/<([^>]+@[^>]+)>/);
  if (angle?.[1]) return angle[1].trim();
  const bare = raw.match(/[^\s<>"]+@[^\s<>"]+/);
  return bare?.[0]?.trim();
}

export function parseMessageIdFromSource(source: string): string | undefined {
  const m = source.match(/^message-id:\s*(.+)$/im);
  if (!m?.[1]) return undefined;
  return m[1].trim().replace(/^<|>$/g, '').replace(/^<|>$/g, '');
}

export function parseReplyToFromSource(source: string): string | undefined {
  const m = source.match(/^reply-to:\s*(.+)$/im);
  if (!m?.[1]) return undefined;
  return extractEmailAddress(m[1]);
}

export function replySubject(original: string): string {
  const t = original.trim() || '(no subject)';
  return /^re\s*:/i.test(t) ? t : `Re: ${t}`;
}

const BODY_CAP = 12_000;
const SEARCH_FETCH_CAP = 80;

function addressList(
  list: Array<{ name?: string | null; address?: string | null }> | undefined,
): string {
  if (!list || list.length === 0) return '';
  return list
    .map((a) => {
      const addr = a.address?.trim() ?? '';
      const name = a.name?.trim() ?? '';
      if (name && addr) return `${name} <${addr}>`;
      return name || addr;
    })
    .filter(Boolean)
    .join(', ');
}

/** Strip HTML tags / entities for display (HUD snippets, tools). */
export function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => {
      const code = Number.parseInt(h, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** Prefer text/plain; fall back to stripped HTML / raw. */
export function extractMailBody(source: string): string {
  const normalized = source.replace(/\r\n/g, '\n');
  const plain = extractMimePart(normalized, 'text/plain');
  if (plain) {
    const text = decodeTransfer(plain).trim();
    // Some clients put HTML in a "plain" part — still strip tags.
    if (/<[a-z][\s\S]*>/i.test(text)) return stripHtmlToText(text);
    return text;
  }
  const html = extractMimePart(normalized, 'text/html');
  if (html) return stripHtmlToText(decodeTransfer(html));
  // Single-part body after headers
  const sep = normalized.indexOf('\n\n');
  const raw = sep >= 0 ? normalized.slice(sep + 2) : normalized;
  const decoded = decodeTransfer({ body: raw, transferEncoding: guessTransfer(normalized), charset: 'utf-8' });
  if (/<[a-z][\s\S]*>/i.test(decoded)) return stripHtmlToText(decoded);
  return decoded.trim();
}

interface MimePart {
  body: string;
  transferEncoding: string;
  charset: string;
}

function extractMimePart(source: string, mime: string): MimePart | undefined {
  const lower = source.toLowerCase();
  const marker = `content-type: ${mime}`;
  const idx = lower.indexOf(marker);
  if (idx < 0) return undefined;
  const afterHeader = source.indexOf('\n\n', idx);
  if (afterHeader < 0) return undefined;
  const headerBlock = source.slice(idx, afterHeader);
  let body = source.slice(afterHeader + 2);
  // Cut at next boundary if present
  const boundaryMatch = source
    .slice(Math.max(0, idx - 200), idx)
    .match(/boundary="?([^"\s;]+)"?/i);
  if (boundaryMatch?.[1]) {
    const b = `--${boundaryMatch[1]}`;
    const end = body.indexOf(b);
    if (end >= 0) body = body.slice(0, end);
  }
  const cte =
    headerBlock.match(/content-transfer-encoding:\s*([^\s;]+)/i)?.[1]?.toLowerCase() ??
    '7bit';
  const charset =
    headerBlock.match(/charset\s*=\s*"?([^";\s]+)"?/i)?.[1]?.toLowerCase() ?? 'utf-8';
  return { body, transferEncoding: cte, charset };
}

function guessTransfer(headers: string): string {
  return headers.match(/content-transfer-encoding:\s*([^\s;]+)/i)?.[1]?.toLowerCase() ?? '7bit';
}

function decodeTransfer(part: MimePart | string): string {
  if (typeof part === 'string') {
    return decodeQuotedPrintableish(part);
  }
  const { body, transferEncoding, charset } = part;
  if (transferEncoding === 'base64') {
    try {
      const cleaned = body.replace(/\s+/g, '');
      return Buffer.from(cleaned, 'base64').toString(charset === 'utf-8' ? 'utf8' : 'utf8');
    } catch {
      return body;
    }
  }
  if (transferEncoding === 'quoted-printable' || /=[0-9A-Fa-f]{2}/.test(body)) {
    return decodeQuotedPrintableish(body);
  }
  return body;
}

/**
 * Light QP decode + UTF-8. Bytes from =XX are re-joined as UTF-8 so
 * `=C3=B3` → "ó" (not the mojibake "Ã³").
 */
export function decodeQuotedPrintableish(raw: string): string {
  const soft = raw.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < soft.length; i += 1) {
    if (soft[i] === '=' && /^[0-9A-Fa-f]{2}/.test(soft.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(soft.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(soft.charCodeAt(i) & 0xff);
    }
  }
  try {
    return Buffer.from(bytes).toString('utf8');
  } catch {
    return soft;
  }
}

export function truncateBody(text: string, cap = BODY_CAP): { text: string; truncated: boolean } {
  if (text.length <= cap) return { text, truncated: false };
  return { text: `${text.slice(0, cap)}\n…[truncated]`, truncated: true };
}

async function withMailbox<T>(options: {
  host: string;
  port: number;
  tls: boolean;
  account: ImapAccount;
  folder: string;
  signal?: AbortSignal;
  run: (client: ImapFlow) => Promise<T>;
}): Promise<T> {
  if (options.signal?.aborted) throw new Error('cancelled');
  const client = new ImapFlow({
    host: options.host,
    port: options.port,
    secure: options.tls,
    auth: { user: options.account.user, pass: options.account.pass },
    logger: false,
    emitLogs: false,
  });
  try {
    await client.connect();
    const lock = await client.getMailboxLock(options.folder);
    try {
      return await options.run(client);
    } finally {
      lock.release();
    }
  } finally {
    try {
      await client.logout();
    } catch {
      client.close();
    }
  }
}

export async function searchMailboxMessages(options: {
  host: string;
  port: number;
  tls: boolean;
  account: ImapAccount;
  folder?: string;
  unreadOnly?: boolean;
  query?: string;
  since?: Date;
  limit?: number;
  signal?: AbortSignal;
}): Promise<MailHeader[]> {
  const folder = options.folder ?? 'INBOX';
  const limit = Math.min(Math.max(options.limit ?? 10, 1), 20);

  return withMailbox({
    host: options.host,
    port: options.port,
    tls: options.tls,
    account: options.account,
    folder,
    ...(options.signal ? { signal: options.signal } : {}),
    async run(client) {
      const query: Record<string, unknown> = {};
      if (options.unreadOnly) query['seen'] = false;
      if (options.since) query['since'] = options.since;
      if (options.query && options.query.trim()) {
        // OR subject/from — imapflow accepts or arrays
        const q = options.query.trim();
        query['or'] = [{ subject: q }, { from: q }, { body: q }];
      }

      const searched =
        Object.keys(query).length > 0
          ? await client.search(query, { uid: true })
          : await client.search({ all: true }, { uid: true });

      if (!Array.isArray(searched) || searched.length === 0) return [];

      const newestFirst = [...searched].sort((a, b) => b - a).slice(0, SEARCH_FETCH_CAP);
      const out: MailHeader[] = [];

      for await (const msg of client.fetch(
        newestFirst,
        { uid: true, envelope: true, flags: true, internalDate: true },
        { uid: true },
      )) {
        if (typeof msg.uid !== 'number') continue;
        const flags = msg.flags ?? new Set<string>();
        const unseen = !flags.has('\\Seen') && !flags.has('Seen');
        out.push({
          uid: msg.uid,
          account: options.account.user,
          folder,
          subject: (msg.envelope?.subject ?? '(no subject)').trim().slice(0, 200),
          from: addressList(msg.envelope?.from).slice(0, 200),
          date: msg.internalDate
            ? new Date(msg.internalDate).toISOString()
            : (msg.envelope?.date?.toISOString?.() ?? ''),
          unseen,
        });
        if (out.length >= limit) break;
      }

      return out;
    },
  });
}

/**
 * Append an outbound copy to the mailbox \\Sent folder (so Apple Mail / webmail
 * show it under Enviados). SMTP submission alone never does this.
 */
export async function appendSentCopy(options: {
  host: string;
  port: number;
  tls: boolean;
  account: ImapAccount;
  rawRfc822: string;
  signal?: AbortSignal;
}): Promise<{ folder: string }> {
  if (options.signal?.aborted) throw new Error('cancelled');
  const client = new ImapFlow({
    host: options.host,
    port: options.port,
    secure: options.tls,
    auth: { user: options.account.user, pass: options.account.pass },
    logger: false,
    emitLogs: false,
  });
  try {
    await client.connect();
    const boxes = await client.list();
    const sent =
      boxes.find((b) => b.specialUse === '\\Sent') ??
      boxes.find((b) => /(^|[./])sent( items)?$/i.test(b.path)) ??
      boxes.find((b) => /sent|enviados/i.test(b.path));
    if (!sent) {
      throw new Error('sent_folder_not_found');
    }
    const raw = options.rawRfc822.replace(/\r?\n/g, '\r\n');
    await client.append(sent.path, Buffer.from(raw, 'utf8'), ['\\Seen']);
    return { folder: sent.path };
  } finally {
    try {
      await client.logout();
    } catch {
      client.close();
    }
  }
}

export async function readMailboxMessage(options: {
  host: string;
  port: number;
  tls: boolean;
  account: ImapAccount;
  folder?: string;
  uid: number;
  signal?: AbortSignal;
}): Promise<MailMessage> {
  const folder = options.folder ?? 'INBOX';

  return withMailbox({
    host: options.host,
    port: options.port,
    tls: options.tls,
    account: options.account,
    folder,
    ...(options.signal ? { signal: options.signal } : {}),
    async run(client) {
      const msg = await client.fetchOne(
        String(options.uid),
        { uid: true, envelope: true, flags: true, internalDate: true, source: true },
        { uid: true },
      );
      if (!msg || typeof msg.uid !== 'number') {
        throw new Error(`mail_not_found:uid=${String(options.uid)}`);
      }
      const sourceBuf = msg.source;
      const source =
        typeof sourceBuf === 'string'
          ? sourceBuf
          : Buffer.isBuffer(sourceBuf)
            ? sourceBuf.toString('utf8')
            : '';
      const extracted = extractMailBody(source);
      const { text, truncated } = truncateBody(extracted || '(empty body)');
      const flags = msg.flags ?? new Set<string>();
      const fromLine = addressList(msg.envelope?.from).slice(0, 200);
      const replyToHeader = parseReplyToFromSource(source);
      const messageId =
        (typeof msg.envelope?.messageId === 'string' && msg.envelope.messageId
          ? msg.envelope.messageId.replace(/^<|>$/g, '')
          : undefined) ?? parseMessageIdFromSource(source);
      const replyToEmail =
        replyToHeader ??
        extractEmailAddress(addressList(msg.envelope?.replyTo)) ??
        extractEmailAddress(fromLine);
      return {
        uid: msg.uid,
        account: options.account.user,
        folder,
        subject: (msg.envelope?.subject ?? '(no subject)').trim().slice(0, 200),
        from: fromLine,
        date: msg.internalDate
          ? new Date(msg.internalDate).toISOString()
          : (msg.envelope?.date?.toISOString?.() ?? ''),
        unseen: !flags.has('\\Seen') && !flags.has('Seen'),
        bodyText: text,
        truncated,
        ...(messageId ? { messageId } : {}),
        ...(replyToEmail ? { replyToEmail } : {}),
      };
    },
  });
}
