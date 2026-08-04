import { z } from 'zod';
import type { MailDraft, MailPreview, MailPreviewItem, ToolDeclaration } from '@jarvis/contracts';
import type { RegisteredTool } from './types.js';
import { inferLanguage } from '../agents/style.js';
import { loadProjectStatsConfig } from '../stats/config.js';
import { loadProjectSecrets } from '../stats/secrets.js';
import { resolveImapAccounts, resolveImapHost } from '../stats/collectors/imap-accounts.js';
import {
  appendSentCopy,
  extractEmailAddress,
  readMailboxMessage,
  replySubject,
  searchMailboxMessages,
  stripHtmlToText,
  truncateBody,
  type MailHeader,
} from '../stats/collectors/mail-read.js';
import { resolveSmtpConfig, sendSmtpMail } from '../stats/collectors/mail-smtp.js';
import { clearMailDraft, getMailDraft, setMailDraft } from '../mail/draft-store.js';
import {
  formatAvailableMailboxes,
  pickImapAccounts,
  sanitizeMailSearchQuery,
} from '../mail/mailboxes.js';
import { resolveMailSignature } from '../mail/signature.js';

/** Hard cap for cinematic unread/preview HUD cards. */
export const MAIL_PREVIEW_MAX = 4;
const PREVIEW_SNIPPET_CAP = 480;

export const MailInboxInputSchema = z.object({
  action: z.enum(['search', 'read', 'preview', 'draft', 'send', 'discard']),
  /**
   * Which of our mailboxes to use. Aliases OK: support/soporte/ayuda → soporte@…,
   * info → info@…. Do NOT put mailbox names in `query`.
   */
  account: z.string().max(120).optional(),
  folder: z.string().min(1).max(80).default('INBOX'),
  /** Search: default false. Preview: default true (show unread). */
  unreadOnly: z.boolean().optional(),
  /**
   * Person/topic only (subject/from/body). Never “support”/“soporte”/“info” —
   * use `account` for the mailbox. Omit to list recent mail in that mailbox.
   */
  query: z.string().max(200).optional(),
  /** Look back this many days (search). Default 14. */
  sinceDays: z.number().int().min(0).max(90).default(14),
  limit: z.number().int().min(1).max(20).default(10),
  /** Required for action=read or draft (reply-to uid). */
  uid: z.number().int().positive().optional(),
  /** Reply / compose body (draft). */
  body: z.string().min(1).max(20_000).optional(),
  /** Override To (draft). Defaults to Reply-To/From of original. */
  to: z.string().max(400).optional(),
  /** Override subject (draft). Defaults to Re: original. */
  subject: z.string().max(300).optional(),
});

export const MailInboxOutputSchema = z.object({
  ok: z.boolean(),
  action: z.enum(['search', 'read', 'preview', 'draft', 'send', 'discard']),
  account: z.string().optional(),
  messages: z
    .array(
      z.object({
        uid: z.number().int(),
        account: z.string(),
        folder: z.string(),
        subject: z.string(),
        from: z.string(),
        date: z.string(),
        unseen: z.boolean(),
        bodyText: z.string().optional(),
        truncated: z.boolean().optional(),
      }),
    )
    .default([]),
  draft: z
    .object({
      id: z.string(),
      account: z.string(),
      to: z.string(),
      subject: z.string(),
      body: z.string(),
      signature: z.object({
        kind: z.enum(['image', 'text']),
        text: z.string(),
        imageBase64: z.string().optional(),
        imageMime: z.literal('image/png').optional(),
      }),
      inReplyToUid: z.number().optional(),
      createdAt: z.string(),
    })
    .optional(),
  preview: z
    .object({
      title: z.string(),
      totalMatching: z.number().int(),
      shown: z.number().int(),
      createdAt: z.string(),
    })
    .optional(),
  /** Present only when action=send succeeded — cite these to the user. */
  sent: z
    .object({
      to: z.string(),
      from: z.string(),
      subject: z.string(),
      messageId: z.string(),
      smtpAccepted: z.string(),
      savedToSent: z.boolean(),
      sentFolder: z.string().optional(),
    })
    .optional(),
  /** Soft hint when draft body language ≠ original (model should redraft). */
  warning: z.string().optional(),
  error: z.string().optional(),
});

/** Clean IMAP/MIME leftovers before showing a HUD snippet. */
export function previewSnippet(bodyText: string): { snippet: string; truncated: boolean } {
  let cleaned = bodyText;
  if (/<[a-z][\s\S]*>/i.test(cleaned) || /&nbsp;|&amp;|&#/i.test(cleaned)) {
    cleaned = stripHtmlToText(cleaned);
  }
  cleaned = cleaned
    .replace(/content-type\s*:[\s\S]{0,80}/gi, ' ')
    .replace(/charset\s*=\s*"?[\w-]+"?/gi, ' ')
    .replace(/content-transfer-encoding\s*:[\s\S]{0,40}/gi, ' ')
    .replace(/--[0-9a-fA-F._=-]{12,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) cleaned = '(empty body)';
  const { text, truncated } = truncateBody(cleaned, PREVIEW_SNIPPET_CAP);
  return { snippet: text.replace(/\n…\[truncated\]$/, '…'), truncated };
}

function draftOut(draft: MailDraft) {
  return {
    id: draft.id,
    account: draft.account,
    to: draft.to,
    subject: draft.subject,
    body: draft.body,
    signature: {
      kind: draft.signature.kind,
      text: draft.signature.text,
      ...(draft.signature.imageBase64
        ? { imageBase64: draft.signature.imageBase64, imageMime: 'image/png' as const }
        : {}),
    },
    createdAt: draft.createdAt,
    ...(draft.inReplyToUid !== undefined ? { inReplyToUid: draft.inReplyToUid } : {}),
  };
}

export const mailInboxDeclaration: ToolDeclaration = {
  name: 'mail_inbox',
  description:
    'IMAP search/read + UI previews + staged reply drafts. ' +
    'Mailboxes: use account=support|soporte|ayuda for soporte@…, account=info for info@… ' +
    '(English “support” maps to soporte — never put support/soporte/info in query). ' +
    'List last N: search with account + limit, no query, unreadOnly=false. ' +
    'Find person: account + query=name only. ' +
    'preview={unreadOnly:true} shows ≤4 cards. draft stages reply (no send); body = inbound language; send after confirm. Never invent mail.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 90_000,
  maxOutputBytes: 32_000,
};

export const mailInboxTool: RegisteredTool<
  typeof MailInboxInputSchema,
  typeof MailInboxOutputSchema
> = {
  declaration: mailInboxDeclaration,
  inputSchema: MailInboxInputSchema,
  outputSchema: MailInboxOutputSchema,
  async execute(input, ctx) {
    const projectId = ctx.project.id;

    if (input.action === 'discard') {
      clearMailDraft(projectId);
      ctx.store.emitEvent({ type: 'mail.draft.clear' });
      return MailInboxOutputSchema.parse({
        ok: true,
        action: 'discard',
        messages: [],
      });
    }

    if (input.action === 'send') {
      const staged = getMailDraft(projectId);
      if (!staged) {
        return MailInboxOutputSchema.parse({
          ok: false,
          action: 'send',
          messages: [],
          error: 'no_staged_draft: call draft first, then wait for user confirm before send',
        });
      }
      const config = await loadProjectStatsConfig(ctx.project.rootPath);
      const secrets = await loadProjectSecrets(ctx.project.rootPath);
      const src = config?.sources['imap'] ?? {};
      const prefix = typeof src.envPrefix === 'string' ? src.envPrefix : 'STATS_IMAP_';
      const {
        host: imapHost,
        port: imapPort,
        tls: imapTls,
      } = resolveImapHost(secrets, src, prefix);
      const accounts = pickImapAccounts(resolveImapAccounts(secrets, prefix), staged.account);
      const account =
        accounts.find((a) => a.user === staged.account) ?? accounts[0];
      if (!imapHost || !account) {
        return MailInboxOutputSchema.parse({
          ok: false,
          action: 'send',
          messages: [],
          error: 'imap_unconfigured',
        });
      }
      const smtpPrefix = prefix.endsWith('IMAP_')
        ? prefix.replace(/IMAP_$/, '')
        : 'STATS_';
      const smtp = resolveSmtpConfig(secrets, imapHost, smtpPrefix);
      const toAddr = extractEmailAddress(staged.to) ?? staged.to;
      try {
        const smtpResult = await sendSmtpMail({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          user: account.user,
          pass: account.pass,
          from: account.user,
          to: toAddr,
          subject: staged.subject,
          body: staged.body,
          signature: staged.signature,
          ...(staged.inReplyToMessageId
            ? { inReplyTo: staged.inReplyToMessageId }
            : {}),
          signal: ctx.signal,
        });
        let savedToSent = false;
        let sentFolder: string | undefined;
        try {
          const appended = await appendSentCopy({
            host: imapHost,
            port: imapPort,
            tls: imapTls,
            account,
            rawRfc822: smtpResult.raw,
            signal: ctx.signal,
          });
          savedToSent = true;
          sentFolder = appended.folder;
        } catch (appendErr: unknown) {
          // Delivery already succeeded — Sent copy is best-effort.
          const detail =
            appendErr instanceof Error ? appendErr.message : 'append_sent_failed';
          console.warn(`[mail] SMTP ok but Sent append failed: ${detail}`);
        }
        clearMailDraft(projectId);
        ctx.store.emitEvent({ type: 'mail.draft.clear' });
        ctx.store.appendAudit({
          actor: 'agent',
          category: 'tool',
          summary: `mail sent to ${toAddr}: ${staged.subject}`,
          sessionId: ctx.sessionId,
          data: {
            to: toAddr,
            subject: staged.subject,
            account: account.user,
            messageId: smtpResult.messageId,
            smtpAccepted: smtpResult.acceptedLine,
            savedToSent,
            ...(sentFolder ? { sentFolder } : {}),
          },
        });
        console.info(
          `[mail] sent ok from=${account.user} to=${toAddr} id=${smtpResult.messageId} sentFolder=${sentFolder ?? 'none'}`,
        );
        return MailInboxOutputSchema.parse({
          ok: true,
          action: 'send',
          account: account.user,
          messages: [],
          sent: {
            to: toAddr,
            from: account.user,
            subject: staged.subject,
            messageId: smtpResult.messageId,
            smtpAccepted: smtpResult.acceptedLine,
            savedToSent,
            ...(sentFolder ? { sentFolder } : {}),
          },
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'smtp_send_failed';
        console.error(`[mail] send failed: ${message}`);
        return MailInboxOutputSchema.parse({
          ok: false,
          action: 'send',
          messages: [],
          error: message,
        });
      }
    }

    const config = await loadProjectStatsConfig(ctx.project.rootPath);
    const secrets = await loadProjectSecrets(ctx.project.rootPath);
    const src = config?.sources['imap'] ?? {};
    const prefix = typeof src.envPrefix === 'string' ? src.envPrefix : 'STATS_IMAP_';
    const { host, port, tls } = resolveImapHost(secrets, src, prefix);
    const allConfigured = resolveImapAccounts(secrets, prefix);
    const accounts = pickImapAccounts(allConfigured, input.account);
    const folder =
      input.folder ||
      (typeof src.folder === 'string' && src.folder ? src.folder : 'INBOX');
    const searchQuery = sanitizeMailSearchQuery(input.query);

    if (!host || allConfigured.length === 0) {
      return MailInboxOutputSchema.parse({
        ok: false,
        action: input.action,
        messages: [],
        error: 'imap_unconfigured: set STATS_IMAP_HOST and USER/PASS (or ACCOUNTS JSON)',
      });
    }

    if (accounts.length === 0) {
      return MailInboxOutputSchema.parse({
        ok: false,
        action: input.action,
        messages: [],
        error:
          `unknown_mailbox: no match for “${input.account?.trim() ?? ''}”. ` +
          `Available: ${formatAvailableMailboxes(allConfigured)}. ` +
          `Use account=support|soporte or account=info (aliases OK).`,
      });
    }

    try {
      if (input.action === 'search') {
        const since =
          input.sinceDays > 0
            ? new Date(Date.now() - input.sinceDays * 86_400_000)
            : undefined;
        const unreadOnly = input.unreadOnly ?? false;
        const all: MailHeader[] = [];
        for (const account of accounts) {
          if (ctx.signal.aborted) throw new Error('cancelled');
          const rows = await searchMailboxMessages({
            host,
            port,
            tls,
            account,
            folder,
            unreadOnly,
            ...(searchQuery ? { query: searchQuery } : {}),
            ...(since ? { since } : {}),
            limit: input.limit,
            signal: ctx.signal,
          });
          all.push(...rows);
        }
        all.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
        return MailInboxOutputSchema.parse({
          ok: true,
          action: 'search',
          ...(accounts.length === 1 ? { account: accounts[0]!.user } : {}),
          messages: all.slice(0, input.limit),
        });
      }

      if (input.action === 'preview') {
        const since =
          input.sinceDays > 0
            ? new Date(Date.now() - input.sinceDays * 86_400_000)
            : undefined;
        // Show-unread is the default UX when the model omits the flag.
        const unreadOnly = input.unreadOnly ?? true;
        const searchLimit = Math.min(Math.max(input.limit, MAIL_PREVIEW_MAX), 20);
        const all: MailHeader[] = [];
        for (const account of accounts) {
          if (ctx.signal.aborted) throw new Error('cancelled');
          const rows = await searchMailboxMessages({
            host,
            port,
            tls,
            account,
            folder,
            unreadOnly,
            ...(searchQuery ? { query: searchQuery } : {}),
            ...(since ? { since } : {}),
            limit: searchLimit,
            signal: ctx.signal,
          });
          all.push(...rows);
        }
        all.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
        const totalMatching = all.length;
        const toShow = all.slice(0, MAIL_PREVIEW_MAX);
        const items: MailPreviewItem[] = [];
        for (const row of toShow) {
          if (ctx.signal.aborted) throw new Error('cancelled');
          const account = accounts.find((a) => a.user === row.account);
          if (!account) continue;
          try {
            const msg = await readMailboxMessage({
              host,
              port,
              tls,
              account,
              folder: row.folder,
              uid: row.uid,
              signal: ctx.signal,
            });
            const { snippet, truncated } = previewSnippet(msg.bodyText);
            items.push({
              uid: msg.uid,
              account: msg.account,
              folder: msg.folder,
              subject: msg.subject || '(no subject)',
              from: msg.from || '(unknown)',
              date: msg.date,
              unseen: msg.unseen,
              snippet,
              truncated: truncated || msg.truncated,
            });
          } catch {
            const { snippet, truncated } = previewSnippet('(body unavailable)');
            items.push({
              uid: row.uid,
              account: row.account,
              folder: row.folder,
              subject: row.subject || '(no subject)',
              from: row.from || '(unknown)',
              date: row.date,
              unseen: row.unseen,
              snippet,
              truncated,
            });
          }
        }

        if (items.length === 0) {
          ctx.store.emitEvent({ type: 'mail.preview.clear' });
          return MailInboxOutputSchema.parse({
            ok: true,
            action: 'preview',
            ...(accounts.length === 1 ? { account: accounts[0]!.user } : {}),
            messages: [],
            preview: {
              title: unreadOnly ? 'Unread mail' : 'Mail',
              totalMatching: 0,
              shown: 0,
              createdAt: new Date().toISOString(),
            },
          });
        }

        const preview: MailPreview = {
          title: unreadOnly ? 'Unread mail' : 'Mail',
          totalMatching,
          messages: items,
          createdAt: new Date().toISOString(),
        };
        ctx.store.emitEvent({ type: 'mail.preview', preview });
        return MailInboxOutputSchema.parse({
          ok: true,
          action: 'preview',
          ...(accounts.length === 1 ? { account: accounts[0]!.user } : {}),
          messages: items.map((m) => ({
            uid: m.uid,
            account: m.account,
            folder: m.folder,
            subject: m.subject,
            from: m.from,
            date: m.date,
            unseen: m.unseen,
            bodyText: m.snippet,
            truncated: m.truncated,
          })),
          preview: {
            title: preview.title,
            totalMatching: preview.totalMatching,
            shown: items.length,
            createdAt: preview.createdAt,
          },
        });
      }

      if (input.action === 'read') {
        if (typeof input.uid !== 'number') {
          throw new Error('mail_read_requires_uid');
        }
        let lastErr: string | undefined;
        for (const account of accounts) {
          if (ctx.signal.aborted) throw new Error('cancelled');
          try {
            const msg = await readMailboxMessage({
              host,
              port,
              tls,
              account,
              folder,
              uid: input.uid,
              signal: ctx.signal,
            });
            return MailInboxOutputSchema.parse({
              ok: true,
              action: 'read',
              account: account.user,
              messages: [
                {
                  uid: msg.uid,
                  account: msg.account,
                  folder: msg.folder,
                  subject: msg.subject,
                  from: msg.from,
                  date: msg.date,
                  unseen: msg.unseen,
                  bodyText: msg.bodyText,
                  truncated: msg.truncated,
                },
              ],
            });
          } catch (err: unknown) {
            lastErr = err instanceof Error ? err.message : 'mail_read_failed';
          }
        }
        return MailInboxOutputSchema.parse({
          ok: false,
          action: 'read',
          messages: [],
          error: lastErr ?? 'mail_not_found',
        });
      }

      // draft
      if (typeof input.uid !== 'number') {
        throw new Error('mail_draft_requires_uid');
      }
      if (!input.body?.trim()) {
        throw new Error('mail_draft_requires_body');
      }
      let lastErr: string | undefined;
      for (const account of accounts) {
        if (ctx.signal.aborted) throw new Error('cancelled');
        try {
          const original = await readMailboxMessage({
            host,
            port,
            tls,
            account,
            folder,
            uid: input.uid,
            signal: ctx.signal,
          });
          const to =
            input.to?.trim() ||
            original.replyToEmail ||
            extractEmailAddress(original.from);
          if (!to) {
            throw new Error('mail_draft_missing_to');
          }
          const subject = input.subject?.trim() || replySubject(original.subject);
          const signature = await resolveMailSignature(account.user);
          const body = input.body.trim();
          const draft = setMailDraft(projectId, {
            account: account.user,
            to,
            subject,
            body,
            signature,
            inReplyToUid: original.uid,
            ...(original.messageId ? { inReplyToMessageId: original.messageId } : {}),
            folder,
          });
          ctx.store.emitEvent({ type: 'mail.preview.clear' });
          ctx.store.emitEvent({ type: 'mail.draft', draft });
          const originalLang = inferLanguage(original.bodyText || original.subject);
          const bodyLang = inferLanguage(body);
          const warning =
            originalLang !== 'unknown' &&
            bodyLang !== 'unknown' &&
            originalLang !== bodyLang
              ? `reply_language_mismatch: original appears ${originalLang}; rewrite draft body in ${originalLang} (chat ACKs stay English). Do not send until fixed.`
              : undefined;
          return MailInboxOutputSchema.parse({
            ok: true,
            action: 'draft',
            account: account.user,
            messages: [],
            draft: draftOut(draft),
            ...(warning ? { warning } : {}),
          });
        } catch (err: unknown) {
          lastErr = err instanceof Error ? err.message : 'mail_draft_failed';
        }
      }
      return MailInboxOutputSchema.parse({
        ok: false,
        action: 'draft',
        messages: [],
        error: lastErr ?? 'mail_draft_failed',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'mail_inbox_failed';
      return MailInboxOutputSchema.parse({
        ok: false,
        action: input.action,
        messages: [],
        error: message,
      });
    }
  },
};
