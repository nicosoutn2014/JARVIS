import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  SavedConversationFileSchema,
  SavedConversationSchema,
  type ChatMessage,
  type Project,
  type SavedConversation,
  type SavedConversationSummary,
} from '@jarvis/contracts';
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
    out.push({ role: m.role, content });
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
}): Promise<SavedConversation> {
  const messages = toPersistable(options.messages);
  if (messages.length === 0) {
    throw new Error('empty_conversation');
  }
  const projectKey = conversationKeyForProject(options.project);
  const file = await loadConversationFile(projectKey);
  const now = new Date().toISOString();
  const record = SavedConversationSchema.parse({
    id: randomUUID(),
    title: resolveTitle(options.messages, options.title),
    pinned: true,
    createdAt: now,
    updatedAt: now,
    ...(options.project ? { projectId: options.project.id } : {}),
    ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
    messages,
  });
  // Newest pinned first.
  const next = [record, ...file.conversations.filter((c) => c.id !== record.id)].slice(
    0,
    MAX_SAVED,
  );
  await writeConversationFile(projectKey, next);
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
  return true;
}
