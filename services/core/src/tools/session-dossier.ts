import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { DossierEntryViewSchema } from '@jarvis/contracts';
import type { RegisteredTool } from './types.js';
import { listDossierEntries } from '../dossier/store.js';

export const SessionDossierInputSchema = z.object({
  agentId: z.string().min(1).max(40).optional(),
  /** When false (default), omit stale entries from the list. */
  includeStale: z.boolean().default(false),
  limit: z.number().int().min(1).max(24).default(8),
});

export const SessionDossierOutputSchema = z.object({
  entries: z.array(DossierEntryViewSchema),
  hint: z.string(),
});

export const sessionDossierDeclaration: ToolDeclaration = {
  name: 'session_dossier',
  description:
    'Read the durable specialist dossier for this project (rich facts from past jobs). Use for follow-ups like “what revenue did you quote?” without re-delegating. Check freshness: fresh/aging → answer; stale or user wants “now” → refresh/delegate.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 5_000,
  maxOutputBytes: 48_000,
};

export const sessionDossierTool: RegisteredTool<
  typeof SessionDossierInputSchema,
  typeof SessionDossierOutputSchema
> = {
  declaration: sessionDossierDeclaration,
  inputSchema: SessionDossierInputSchema,
  outputSchema: SessionDossierOutputSchema,
  async execute(input, ctx) {
    const all = await listDossierEntries(ctx.project.rootPath, {
      ...(input.agentId ? { agentId: input.agentId } : {}),
    });
    const filtered = input.includeStale
      ? all
      : all.filter((e) => e.freshness !== 'stale');
    const entries = filtered.slice(0, input.limit);
    return SessionDossierOutputSchema.parse({
      entries,
      hint:
        entries.length === 0
          ? 'No dossier entries (or all stale). Delegate or refresh the specialist.'
          : 'Use facts/summary when freshness is fresh or aging. If stale, or user asks for current numbers, call stats_snapshot/stats_collect or delegate.',
    });
  },
};
