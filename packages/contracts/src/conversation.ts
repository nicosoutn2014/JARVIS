import { z } from 'zod';
import { ChatAttachmentRefSchema } from './attachments.js';
import { ResultPanelSchema } from './result-panel.js';
import { SessionWorkingMemorySchema } from './session-wm.js';

/** Persisted chat turn (working-memory shape — user/assistant text only). */
export const SavedChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1),
  attachments: z.array(ChatAttachmentRefSchema).max(4).optional(),
});

/** Result HUD panel snapshot (restored minimized on resume). */
export const SavedResultPanelSchema = z.object({
  id: z.string().min(1).max(80).optional(),
  panel: ResultPanelSchema,
});

/**
 * Sticky proposal folder for this chat (`specs/proposals/YYYY-MM-DD-slug`).
 * Restored on resume so later saves keep writing into the same directory.
 */
export const ActiveProposalBindingSchema = z.object({
  folder: z
    .string()
    .min(1)
    .max(240)
    .regex(/^specs\/proposals\/[^/]+$/),
  slug: z.string().min(1).max(64),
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
  /** Hierarchical session WM (Jarvis + specialist lanes) at pin time. */
  workingMemory: SessionWorkingMemorySchema.optional(),
  /** Result HUD tables/charts/markdown from the session (orbit on resume). */
  resultPanels: z.array(SavedResultPanelSchema).max(8).optional(),
  /** Sticky specs/proposals folder bound to this chat. */
  activeProposal: ActiveProposalBindingSchema.optional(),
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
export type SavedResultPanel = z.infer<typeof SavedResultPanelSchema>;
export type ActiveProposalBinding = z.infer<typeof ActiveProposalBindingSchema>;
export type SavedConversation = z.infer<typeof SavedConversationSchema>;
export type SavedConversationFile = z.infer<typeof SavedConversationFileSchema>;
export type SavedConversationSummary = z.infer<typeof SavedConversationSummarySchema>;
