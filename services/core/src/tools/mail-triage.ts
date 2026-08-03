import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import type { RegisteredTool } from './types.js';
import {
  createMailTriageSession,
  MAIL_TRIAGE_MAX,
  triageAdvance,
  triageCurrent,
  triageDone,
  triageRemaining,
  type MailTriageClass,
} from '../mail/triage.js';

export const MailTriageInputSchema = z.object({
  action: z.enum(['start', 'current', 'classify', 'skip', 'next', 'status', 'clear']),
  items: z
    .array(
      z.object({
        uid: z.number().int(),
        account: z.string(),
        folder: z.string().default('INBOX'),
        subject: z.string(),
        from: z.string(),
      }),
    )
    .max(MAIL_TRIAGE_MAX)
    .optional(),
  classification: z.enum(['payment', 'order', 'account', 'spam', 'other']).optional(),
});

export const MailTriageOutputSchema = z.object({
  ok: z.boolean(),
  cursor: z.number().int().optional(),
  remaining: z.number().int().optional(),
  done: z.boolean().optional(),
  current: z
    .object({
      uid: z.number().int(),
      account: z.string(),
      folder: z.string(),
      subject: z.string(),
      from: z.string(),
      classification: z.string().optional(),
    })
    .optional(),
  message: z.string().optional(),
});

export const mailTriageDeclaration: ToolDeclaration = {
  name: 'mail_triage',
  description:
    'Support triage queue ritual (max 5). start with items from mail_inbox preview/search; then current → classify → draft via mail_inbox → next/skip. Cap then re-brief remaining unread.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: 8_000,
};

export const mailTriageTool: RegisteredTool<
  typeof MailTriageInputSchema,
  typeof MailTriageOutputSchema
> = {
  declaration: mailTriageDeclaration,
  inputSchema: MailTriageInputSchema,
  outputSchema: MailTriageOutputSchema,
  async execute(input, ctx) {
    if (input.action === 'clear') {
      ctx.store.setMailTriage(undefined);
      return { ok: true, message: 'triage cleared', done: true, remaining: 0 };
    }
    if (input.action === 'start') {
      if (!input.items?.length) {
        return { ok: false, message: 'items_required' };
      }
      const session = createMailTriageSession(input.items);
      ctx.store.setMailTriage(session);
      const cur = triageCurrent(session);
      return {
        ok: true,
        cursor: 0,
        remaining: triageRemaining(session),
        done: false,
        ...(cur
          ? {
              current: {
                uid: cur.uid,
                account: cur.account,
                folder: cur.folder,
                subject: cur.subject,
                from: cur.from,
              },
            }
          : {}),
      };
    }

    let session = ctx.store.mailTriage;
    if (!session) {
      return { ok: false, message: 'no_triage_session — call start first' };
    }

    if (input.action === 'status') {
      const cur = triageCurrent(session);
      return {
        ok: true,
        cursor: session.cursor,
        remaining: triageRemaining(session),
        done: triageDone(session),
        ...(cur
          ? {
              current: {
                uid: cur.uid,
                account: cur.account,
                folder: cur.folder,
                subject: cur.subject,
                from: cur.from,
                ...(cur.classification ? { classification: cur.classification } : {}),
              },
            }
          : {}),
      };
    }

    if (input.action === 'current') {
      const cur = triageCurrent(session);
      if (!cur) {
        return { ok: true, done: true, remaining: 0, message: 'queue empty' };
      }
      return {
        ok: true,
        cursor: session.cursor,
        remaining: triageRemaining(session),
        done: false,
        current: {
          uid: cur.uid,
          account: cur.account,
          folder: cur.folder,
          subject: cur.subject,
          from: cur.from,
          ...(cur.classification ? { classification: cur.classification } : {}),
        },
      };
    }

    if (input.action === 'classify') {
      if (!input.classification) return { ok: false, message: 'classification_required' };
      const cur = triageCurrent(session);
      if (!cur) return { ok: true, done: true, remaining: 0 };
      const items = session.items.map((it, i) =>
        i === session!.cursor
          ? { ...it, classification: input.classification as MailTriageClass }
          : it,
      );
      session = { ...session, items };
      ctx.store.setMailTriage(session);
      return {
        ok: true,
        cursor: session.cursor,
        remaining: triageRemaining(session),
        current: {
          uid: cur.uid,
          account: cur.account,
          folder: cur.folder,
          subject: cur.subject,
          from: cur.from,
          classification: input.classification,
        },
      };
    }

    if (input.action === 'skip') {
      const cur = triageCurrent(session);
      if (cur) {
        await ctx.store.autonomy?.store?.append({
          kind: 'mail.triage.skip',
          summary: `Skipped mail uid=${String(cur.uid)}: ${cur.subject.slice(0, 80)}`,
          refs: { mailUid: cur.uid },
        });
        const items = session.items.map((it, i) =>
          i === session!.cursor ? { ...it, skipped: true } : it,
        );
        session = triageAdvance({ ...session, items });
        ctx.store.setMailTriage(session);
      }
      const next = triageCurrent(session);
      return {
        ok: true,
        cursor: session.cursor,
        remaining: triageRemaining(session),
        done: triageDone(session),
        ...(next
          ? {
              current: {
                uid: next.uid,
                account: next.account,
                folder: next.folder,
                subject: next.subject,
                from: next.from,
              },
            }
          : {}),
        message: triageDone(session)
          ? 'Triage cap reached — re-brief remaining unread.'
          : 'skipped',
      };
    }

    // next
    session = triageAdvance(session);
    ctx.store.setMailTriage(session);
    const next = triageCurrent(session);
    return {
      ok: true,
      cursor: session.cursor,
      remaining: triageRemaining(session),
      done: triageDone(session),
      ...(next
        ? {
            current: {
              uid: next.uid,
              account: next.account,
              folder: next.folder,
              subject: next.subject,
              from: next.from,
            },
          }
        : {}),
      message: triageDone(session)
        ? 'Triage cap reached — re-brief remaining unread.'
        : 'advanced',
    };
  },
};
