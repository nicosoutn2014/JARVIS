/** In-memory support triage queue for voice/chat ritual (Phase D). */

export const MAIL_TRIAGE_MAX = 5;

export type MailTriageClass =
  | 'payment'
  | 'order'
  | 'account'
  | 'spam'
  | 'other';

export interface MailTriageItem {
  uid: number;
  account: string;
  folder: string;
  subject: string;
  from: string;
  classification?: MailTriageClass;
  skipped?: boolean;
}

export interface MailTriageSession {
  items: MailTriageItem[];
  cursor: number;
  startedAt: string;
  max: number;
}

export function createMailTriageSession(items: MailTriageItem[]): MailTriageSession {
  return {
    items: items.slice(0, MAIL_TRIAGE_MAX),
    cursor: 0,
    startedAt: new Date().toISOString(),
    max: MAIL_TRIAGE_MAX,
  };
}

export function triageCurrent(session: MailTriageSession): MailTriageItem | undefined {
  return session.items[session.cursor];
}

export function triageAdvance(session: MailTriageSession): MailTriageSession {
  return { ...session, cursor: Math.min(session.cursor + 1, session.items.length) };
}

export function triageRemaining(session: MailTriageSession): number {
  return Math.max(0, session.items.length - session.cursor);
}

export function triageDone(session: MailTriageSession): boolean {
  return session.cursor >= session.items.length;
}
