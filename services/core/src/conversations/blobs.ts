import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ChatAttachmentRef } from '@jarvis/contracts';
import type { StoredAttachment } from '../chat/attachment-codec.js';
import { conversationsDir } from './paths.js';

export function conversationBlobsDir(projectKey: string, conversationId: string): string {
  return path.join(conversationsDir(), 'blobs', projectKey, conversationId);
}

export function attachmentBlobPath(
  projectKey: string,
  conversationId: string,
  attachmentId: string,
): string {
  return path.join(conversationBlobsDir(projectKey, conversationId), `${attachmentId}.gz`);
}

export async function writeConversationBlobs(
  projectKey: string,
  conversationId: string,
  items: StoredAttachment[],
): Promise<void> {
  if (items.length === 0) return;
  const dir = conversationBlobsDir(projectKey, conversationId);
  await mkdir(dir, { recursive: true });
  await Promise.all(
    items.map((item) => writeFile(attachmentBlobPath(projectKey, conversationId, item.ref.id), item.gzip)),
  );
}

export async function readConversationBlob(
  projectKey: string,
  conversationId: string,
  ref: ChatAttachmentRef,
): Promise<StoredAttachment | undefined> {
  try {
    const gzip = await readFile(attachmentBlobPath(projectKey, conversationId, ref.id));
    return { ref, gzip };
  } catch {
    return undefined;
  }
}

export async function loadConversationBlobs(
  projectKey: string,
  conversationId: string,
  refs: ChatAttachmentRef[],
): Promise<StoredAttachment[]> {
  const out: StoredAttachment[] = [];
  for (const ref of refs) {
    const item = await readConversationBlob(projectKey, conversationId, ref);
    if (item) out.push(item);
  }
  return out;
}

export async function deleteConversationBlobs(
  projectKey: string,
  conversationId: string,
): Promise<void> {
  await rm(conversationBlobsDir(projectKey, conversationId), { recursive: true, force: true });
}
