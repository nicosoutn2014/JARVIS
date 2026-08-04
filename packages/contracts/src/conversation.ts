import { z } from 'zod';

/** Persisted chat turn (working-memory shape — user/assistant text only). */
export const SavedChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1),
});

export const SavedConversationSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(160),
  pinned: z.boolean().default(true),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  projectId: z.string().optional(),
  sessionId: z.string().optional(),
  messages: z.array(SavedChatMessageSchema).min(1).max(80),
});

export const SavedConversationFileSchema = z.object({
  projectKey: z.string().min(1),
  updatedAt: z.string().datetime(),
  conversations: z.array(SavedConversationSchema).default([]),
});

export const SavedConversationSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  pinned: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  messageCount: z.number().int().nonnegative(),
});

export type SavedChatMessage = z.infer<typeof SavedChatMessageSchema>;
export type SavedConversation = z.infer<typeof SavedConversationSchema>;
export type SavedConversationFile = z.infer<typeof SavedConversationFileSchema>;
export type SavedConversationSummary = z.infer<typeof SavedConversationSummarySchema>;
