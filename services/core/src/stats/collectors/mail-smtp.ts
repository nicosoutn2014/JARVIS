import net from 'node:net';
import tls from 'node:tls';
import type { MailSignature } from '@jarvis/contracts';

export type SmtpSendInput = {
  host: string;
  port: number;
  /** true = implicit TLS (465); false = STARTTLS (587). */
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  to: string;
  subject: string;
  body: string;
  signature: MailSignature;
  inReplyTo?: string;
  references?: string;
  signal?: AbortSignal;
};

function encodeSubject(subject: string): string {
  if (/^[\x20-\x7E]*$/.test(subject)) return subject;
  return `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function plainBody(input: SmtpSendInput): string {
  const body = input.body.replace(/\r?\n/g, '\n').trimEnd();
  return `${body}\n\n${input.signature.text}`;
}

function htmlBody(input: SmtpSendInput): string {
  const bodyHtml = escapeHtml(input.body.replace(/\r?\n/g, '\n'))
    .split('\n')
    .join('<br>\n');
  const sigTextHtml = escapeHtml(input.signature.text).split('\n').join('<br>\n');
  if (input.signature.kind === 'image' && input.signature.imageBase64) {
    return (
      `<div>${bodyHtml}</div><br>\n` +
      `<img src="cid:jarvis-signature" alt="signature" style="max-width:420px;height:auto;" />\n`
    );
  }
  return `<div>${bodyHtml}</div><br>\n<div>${sigTextHtml}</div>\n`;
}

/** Domain for Message-ID / EHLO — never @localhost (spam filters drop those). */
export function mailDomainFromAddress(from: string): string {
  const at = from.lastIndexOf('@');
  if (at <= 0 || at === from.length - 1) return 'localhost';
  const domain = from.slice(at + 1).trim().toLowerCase();
  return domain || 'localhost';
}

export type BuiltMime = {
  /** RFC822 message (CRLF), without SMTP DATA terminator. */
  raw: string;
  messageId: string;
};

/** Build the MIME message for SMTP DATA and IMAP APPEND. */
export function buildMimeMessage(input: SmtpSendInput): BuiltMime {
  const domain = mailDomainFromAddress(input.from);
  const messageId = `<jarvis.${String(Date.now())}.${Math.random().toString(36).slice(2)}@${domain}>`;
  const headers = [
    `From: ${input.from}`,
    `To: ${input.to}`,
    `Subject: ${encodeSubject(input.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
  ];
  if (input.inReplyTo) {
    const mid = input.inReplyTo.startsWith('<') ? input.inReplyTo : `<${input.inReplyTo}>`;
    headers.push(`In-Reply-To: ${mid}`);
    headers.push(`References: ${input.references ? input.references : mid}`);
  }

  const plain = plainBody(input);
  const html = htmlBody(input);
  const hasImage = input.signature.kind === 'image' && Boolean(input.signature.imageBase64);

  let parts: string[];
  if (!hasImage) {
    const alt = `alt_${Math.random().toString(36).slice(2)}`;
    parts = [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${alt}"`,
      '',
      `--${alt}`,
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      plain,
      `--${alt}`,
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      html,
      `--${alt}--`,
      '',
    ];
  } else {
    const related = `rel_${Math.random().toString(36).slice(2)}`;
    const alt = `alt_${Math.random().toString(36).slice(2)}`;
    const b64 = (input.signature.imageBase64 ?? '').replace(/\s+/g, '');
    // Fold base64 at 76 chars (SMTP-friendly)
    const folded = b64.replace(/.{1,76}/g, (m) => `${m}\r\n`).trimEnd();
    parts = [
      ...headers,
      `Content-Type: multipart/related; boundary="${related}"`,
      '',
      `--${related}`,
      `Content-Type: multipart/alternative; boundary="${alt}"`,
      '',
      `--${alt}`,
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      plain,
      `--${alt}`,
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      html,
      `--${alt}--`,
      `--${related}`,
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <jarvis-signature>',
      'Content-Disposition: inline; filename="signature.png"',
      '',
      folded,
      `--${related}--`,
      '',
    ];
  }

  const raw = parts.join('\r\n');
  return { raw, messageId };
}

/** SMTP DATA payload = dot-stuffed MIME + terminating bare dot. */
export function buildData(input: SmtpSendInput): string {
  const { raw } = buildMimeMessage(input);
  return `${raw.replace(/^\./gm, '..')}\r\n.`;
}

class SmtpSession {
  private buf = '';
  private readonly socket: net.Socket | tls.TLSSocket;

  constructor(socket: net.Socket | tls.TLSSocket) {
    this.socket = socket;
  }

  async readCode(expected: number | number[]): Promise<string> {
    const want = Array.isArray(expected) ? expected : [expected];
    for (;;) {
      const idx = this.buf.indexOf('\r\n');
      if (idx >= 0) {
        const line = this.buf.slice(0, idx);
        this.buf = this.buf.slice(idx + 2);
        if (/^\d{3}-/.test(line)) continue;
        const code = Number(line.slice(0, 3));
        if (!want.includes(code)) {
          throw new Error(`smtp_unexpected:${line.slice(0, 120)}`);
        }
        return line;
      }
      const chunk = await this.readChunk();
      this.buf += chunk;
    }
  }

  private readChunk(): Promise<string> {
    return new Promise((resolve, reject) => {
      const onData = (data: Buffer): void => {
        cleanup();
        resolve(data.toString('utf8'));
      };
      const onErr = (err: Error): void => {
        cleanup();
        reject(err);
      };
      const onEnd = (): void => {
        cleanup();
        reject(new Error('smtp_connection_closed'));
      };
      const cleanup = (): void => {
        this.socket.off('data', onData);
        this.socket.off('error', onErr);
        this.socket.off('end', onEnd);
      };
      this.socket.on('data', onData);
      this.socket.on('error', onErr);
      this.socket.on('end', onEnd);
    });
  }

  write(cmd: string): void {
    this.socket.write(`${cmd}\r\n`);
  }

  writeData(data: string): void {
    this.socket.write(`${data}\r\n`);
  }

  end(): void {
    this.socket.end();
  }
}

function connectTcp(options: {
  host: string;
  port: number;
  signal?: AbortSignal;
}): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error('cancelled'));
      return;
    }
    const socket = net.connect({ host: options.host, port: options.port });
    const onAbort = (): void => {
      socket.destroy();
      reject(new Error('cancelled'));
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    socket.setTimeout(30_000);
    socket.once('timeout', () => {
      socket.destroy();
      reject(new Error('smtp_timeout'));
    });
    socket.once('error', (err) => {
      options.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    socket.once('connect', () => {
      options.signal?.removeEventListener('abort', onAbort);
      resolve(socket);
    });
  });
}

function connectTls(options: {
  host: string;
  port: number;
  signal?: AbortSignal;
}): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error('cancelled'));
      return;
    }
    const socket = tls.connect({
      host: options.host,
      port: options.port,
      servername: options.host,
    });
    const onAbort = (): void => {
      socket.destroy();
      reject(new Error('cancelled'));
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    socket.setTimeout(30_000);
    socket.once('timeout', () => {
      socket.destroy();
      reject(new Error('smtp_timeout'));
    });
    socket.once('error', (err) => {
      options.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    socket.once('secureConnect', () => {
      options.signal?.removeEventListener('abort', onAbort);
      resolve(socket);
    });
  });
}

async function upgradeToTls(socket: net.Socket, host: string): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const secure = tls.connect({ socket, servername: host }, () => {
      resolve(secure);
    });
    secure.once('error', reject);
  });
}

export type SmtpSendResult = {
  messageId: string;
  /** Final SMTP response after DATA (e.g. 250 OK id=…). */
  acceptedLine: string;
  /** MIME used for SMTP (also suitable for IMAP APPEND). */
  raw: string;
};

/**
 * Minimal SMTP AUTH LOGIN sender (STARTTLS on 587 or implicit TLS on 465).
 */
export async function sendSmtpMail(input: SmtpSendInput): Promise<SmtpSendResult> {
  const built = buildMimeMessage(input);
  const ehloHost = mailDomainFromAddress(input.from);
  const data = `${built.raw.replace(/^\./gm, '..')}\r\n.`;
  const conn = {
    host: input.host,
    port: input.port,
    ...(input.signal ? { signal: input.signal } : {}),
  };
  let socket: net.Socket | tls.TLSSocket = input.secure
    ? await connectTls(conn)
    : await connectTcp(conn);
  let session = new SmtpSession(socket);

  try {
    await session.readCode(220);
    session.write(`EHLO ${ehloHost}`);
    await session.readCode(250);

    if (!input.secure) {
      session.write('STARTTLS');
      await session.readCode(220);
      socket = await upgradeToTls(socket as net.Socket, input.host);
      session = new SmtpSession(socket);
      session.write(`EHLO ${ehloHost}`);
      await session.readCode(250);
    }

    session.write('AUTH LOGIN');
    await session.readCode(334);
    session.write(Buffer.from(input.user, 'utf8').toString('base64'));
    await session.readCode(334);
    session.write(Buffer.from(input.pass, 'utf8').toString('base64'));
    await session.readCode(235);

    session.write(`MAIL FROM:<${input.from}>`);
    await session.readCode(250);
    session.write(`RCPT TO:<${input.to}>`);
    await session.readCode([250, 251]);
    session.write('DATA');
    await session.readCode(354);
    session.writeData(data);
    const acceptedLine = await session.readCode(250);
    session.write('QUIT');
    try {
      await session.readCode(221);
    } catch {
      /* ignore */
    }
    return {
      messageId: built.messageId,
      acceptedLine,
      raw: built.raw,
    };
  } finally {
    session.end();
  }
}

export function resolveSmtpConfig(
  secrets: Record<string, string>,
  imapHost: string,
  prefix = 'STATS_',
): { host: string; port: number; secure: boolean } {
  const host = secrets[`${prefix}SMTP_HOST`]?.trim() || imapHost;
  const portRaw = Number(secrets[`${prefix}SMTP_PORT`] ?? 587);
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 587;
  const secureFlag = secrets[`${prefix}SMTP_SECURE`];
  const secure = secureFlag === '1' || secureFlag === 'true' || port === 465;
  return { host, port, secure };
}
