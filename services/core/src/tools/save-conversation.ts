import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { saveCurrentConversation } from '../conversations/store.js';
import {
  heuristicConversationTitle,
  summarizeConversationTitle,
} from '../conversations/title-summarize.js';
import type { RegisteredTool } from './types.js';

export const SaveConversationInputSchema = z.object({
  title: z.string().min(1).max(160).optional(),
});

export const SaveConversationOutputSchema = z.object({
  ok: z.boolean(),
  id: z.string().uuid().optional(),
  title: z.string().optional(),
  messageCount: z.number().int().nonnegative().optional(),
  spokenHint: z.string().optional(),
  error: z.string().optional(),
});

export const saveConversationDeclaration: ToolDeclaration = {
  name: 'save_conversation',
  description:
    'Pin the current chat so the user can resume it later from the desktop list. ' +
    'Call when they ask to save / park / continue later. Optional short title; ' +
    'otherwise a Recents-style summary title is generated. Confirm briefly after success.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 45_000,
  maxOutputBytes: 4_000,
};

export const saveConversationTool: RegisteredTool<
  typeof SaveConversationInputSchema,
  typeof SaveConversationOutputSchema
> = {
  declaration: saveConversationDeclaration,
  inputSchema: SaveConversationInputSchema,
  outputSchema: SaveConversationOutputSchema,
  async execute(input, ctx) {
    const history = ctx.store.chatHistory();
    if (history.length === 0) {
      return {
        ok: false,
        error: 'empty_conversation',
        spokenHint: 'Nothing to save yet — say a bit more and I can pin it.',
      };
    }
    try {
      let title = input.title?.trim() ?? '';
      if (title === '') {
        if (ctx.harness) {
          title = await summarizeConversationTitle({
            provider: ctx.harness.provider,
            profile: ctx.harness.resolveProfile('opencode-kimi'),
            messages: history,
            signal: ctx.signal,
          });
        } else {
          title = heuristicConversationTitle(history);
        }
      }
      const wm = ctx.store.sessionWorkingMemory();
      const resultPanels = ctx.store.sessionResultPanels();
      const activeProposal = ctx.store.activeProposalFolder();
      const saved = await saveCurrentConversation({
        project: ctx.project ?? ctx.store.project,
        messages: history,
        title,
        ...(ctx.sessionId !== undefined ? { sessionId: ctx.sessionId } : {}),
        ...(wm !== undefined ? { workingMemory: wm } : {}),
        ...(resultPanels.length > 0 ? { resultPanels } : {}),
        ...(activeProposal !== undefined ? { activeProposal } : {}),
      });
      ctx.store.emitEvent({
        type: 'conversation.saved',
        id: saved.id,
        title: saved.title,
      });
      ctx.store.appendAudit({
        sessionId: ctx.sessionId,
        actor: 'jarvis',
        category: 'session',
        summary: `Pinned conversation: ${saved.title}`,
        data: { id: saved.id, messageCount: saved.messages.length },
      });
      return {
        ok: true,
        id: saved.id,
        title: saved.title,
        messageCount: saved.messages.length,
        spokenHint: `Saved and pinned as “${saved.title}”. You can reopen it from the list anytime.`,
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'save_failed';
      return { ok: false, error: message, spokenHint: 'I could not save that conversation.' };
    }
  },
};
