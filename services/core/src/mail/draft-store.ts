import { randomUUID } from 'node:crypto';
import type { MailDraft } from '@jarvis/contracts';

/** One staged outbound draft per project (conversational confirm via Jarvis). */
const drafts = new Map<string, MailDraft>();

export function getMailDraft(projectId: string): MailDraft | undefined {
  return drafts.get(projectId);
}

export function setMailDraft(
  projectId: string,
  draft: Omit<MailDraft, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
): MailDraft {
  const next: MailDraft = {
    id: draft.id ?? randomUUID(),
    account: draft.account,
    to: draft.to,
    subject: draft.subject,
    body: draft.body,
    signature: draft.signature,
    createdAt: draft.createdAt ?? new Date().toISOString(),
    ...(draft.inReplyToUid !== undefined ? { inReplyToUid: draft.inReplyToUid } : {}),
    ...(draft.inReplyToMessageId ? { inReplyToMessageId: draft.inReplyToMessageId } : {}),
    ...(draft.folder ? { folder: draft.folder } : {}),
  };
  drafts.set(projectId, next);
  return next;
}

export function clearMailDraft(projectId: string): void {
  drafts.delete(projectId);
}
