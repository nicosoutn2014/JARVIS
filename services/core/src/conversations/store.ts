import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  SavedConversationFileSchema,
  SavedConversationSchema,
  type ActiveProposalBinding,
  type ChatMessage,
  type Project,
  type ResultPanel,
  type SavedConversation,
  type SavedConversationSummary,
  type SessionWorkingMemory,
} from '@jarvis/contracts';
import type { StoredAttachment } from '../chat/attachment-codec.js';
import {
  deleteConversationBlobs,
  loadConversationBlobs,
  writeConversationBlobs,
} from './blobs.js';
import {
  conversationKeyForProject,
  conversationsDir,
  conversationsPathForKey,
} from './paths.js';
import { heuristicConversationTitle } from './title-summarize.js';

const MAX_SAVED = 24;
const MAX_MESSAGES = 40;

function resolveTitle(messages: ChatMessage[], override?: string): string {
  const explicit = override?.trim();
  if (explicit) return explicit.slice(0, 160);
  return heuristicConversationTitle(messages);
}

function toPersistable(messages: ChatMessage[]): SavedConversation['messages'] {
  const out: SavedConversation['messages'] = [];
  for (const m of messages) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const content = m.content.trim();
    if (content === '') continue;
    out.push({
      role: m.role,
      content,
      ...(m.attachments && m.attachments.length > 0 ? { attachments: m.attachments } : {}),
    });
  }
  return out.slice(-MAX_MESSAGES);
}

export async function loadConversationFile(projectKey: string) {
  const filePath = conversationsPathForKey(projectKey);
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = SavedConversationFileSchema.safeParse(JSON.parse(raw) as unknown);
    if (parsed.success) return parsed.data;
  } catch {
    // missing / corrupt
  }
  return {
    projectKey,
    updatedAt: new Date(0).toISOString(),
    conversations: [] as SavedConversation[],
  };
}

async function writeConversationFile(
  projectKey: string,
  conversations: SavedConversation[],
): Promise<void> {
  await mkdir(conversationsDir(), { recursive: true });
  const filePath = conversationsPathForKey(projectKey);
  await mkdir(path.dirname(filePath), { recursive: true });
  const body = SavedConversationFileSchema.parse({
    projectKey,
    updatedAt: new Date().toISOString(),
    conversations: conversations.slice(0, MAX_SAVED),
  });
  await writeFile(filePath, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

export async function saveCurrentConversation(options: {
  project: Project | undefined;
  sessionId?: string;
  messages: ChatMessage[];
  title?: string;
  /** When set, overwrite that pinned conversation instead of creating a new one. */
  id?: string;
  workingMemory?: SessionWorkingMemory;
  resultPanels?: ResultPanel[];
  activeProposal?: ActiveProposalBinding;
  attachments?: StoredAttachment[];
}): Promise<SavedConversation> {
  const messages = toPersistable(options.messages);
  if (messages.length === 0) {
    throw new Error('empty_conversation');
  }
  const projectKey = conversationKeyForProject(options.project);
  const file = await loadConversationFile(projectKey);
  const now = new Date().toISOString();
  const existing = options.id
    ? file.conversations.find((c) => c.id === options.id)
    : undefined;
  if (options.id && !existing) {
    throw new Error('not_found');
  }
  const resultPanels =
    options.resultPanels && options.resultPanels.length > 0
      ? options.resultPanels.slice(0, 8).map((panel) => ({ panel }))
      : undefined;
  // Keep the existing title on update unless the caller passes a new one.
  const title = resolveTitle(
    options.messages,
    options.title?.trim() || existing?.title,
  );
  const record = SavedConversationSchema.parse({
    id: existing?.id ?? randomUUID(),
    title,
    pinned: true,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    ...(options.project ? { projectId: options.project.id } : {}),
    ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
    messages,
    ...(options.workingMemory !== undefined
      ? { workingMemory: options.workingMemory }
      : {}),
    ...(resultPanels !== undefined ? { resultPanels } : {}),
    ...(options.activeProposal !== undefined
      ? { activeProposal: options.activeProposal }
      : {}),
  });
  // Newest pinned first (updates also bump to the top).
  const next = [record, ...file.conversations.filter((c) => c.id !== record.id)].slice(
    0,
    MAX_SAVED,
  );
  await writeConversationFile(projectKey, next);
  const refs = messages.flatMap((m) => m.attachments ?? []);
  if (refs.length > 0) {
    const known = new Map((options.attachments ?? []).map((item) => [item.ref.id, item]));
    const missing = refs.filter((ref) => !known.has(ref.id));
    if (missing.length > 0) {
      const loaded = await loadConversationBlobs(projectKey, record.id, missing);
      for (const item of loaded) known.set(item.ref.id, item);
    }
    await writeConversationBlobs(
      projectKey,
      record.id,
      refs.map((ref) => known.get(ref.id)).filter((item): item is StoredAttachment => item !== undefined),
    );
  }
  return record;
}

export async function listPinnedConversations(
  project: Project | undefined,
): Promise<SavedConversationSummary[]> {
  const projectKey = conversationKeyForProject(project);
  const file = await loadConversationFile(projectKey);
  return file.conversations
    .filter((c) => c.pinned)
    .map((c) => ({
      id: c.id,
      title: c.title,
      pinned: c.pinned,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      messageCount: c.messages.length,
    }));
}

export async function getConversation(
  project: Project | undefined,
  id: string,
): Promise<SavedConversation | undefined> {
  const projectKey = conversationKeyForProject(project);
  const file = await loadConversationFile(projectKey);
  return file.conversations.find((c) => c.id === id);
}

export async function deleteConversation(
  project: Project | undefined,
  id: string,
): Promise<boolean> {
  const projectKey = conversationKeyForProject(project);
  const file = await loadConversationFile(projectKey);
  const next = file.conversations.filter((c) => c.id !== id);
  if (next.length === file.conversations.length) return false;
  await writeConversationFile(projectKey, next);
  await deleteConversationBlobs(projectKey, id);
  return true;
}
