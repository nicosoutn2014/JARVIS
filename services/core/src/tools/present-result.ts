import { z } from 'zod';
import {
  ResultPanelSchema,
  type JarvisEvent,
  type ToolDeclaration,
} from '@jarvis/contracts';
import type { RegisteredTool, ToolContext } from './types.js';

export const PresentResultInputSchema = z.object({
  action: z.enum(['show', 'clear']).default('show'),
  panel: ResultPanelSchema.optional(),
});

export const PresentResultOutputSchema = z.object({
  ok: z.boolean(),
  action: z.enum(['show', 'clear']),
  spokenHint: z.string().optional(),
  error: z.string().optional(),
});

export const presentResultDeclaration: ToolDeclaration = {
  name: 'present_result',
  description:
    'Show or clear the Result HUD (table / chart / markdown / diagram / mockup). ' +
    'REQUIRED for any tabular/list/chart/diagram/UI mockup the user asked to see — never put ' +
    'markdown tables, pipe grids, ASCII art, Mermaid fences, or raw HTML in chat (TTS). ' +
    'Speak a short prose summary only; the HUD holds the artifact. ' +
    'kind=diagram → Mermaid in `source` (ASCII ids, quoted labels, include edges A-->B). ' +
    'kind=mockup → self-contained HTML in `html` (phone frame + inline CSS like design-outputs; compact). ' +
    'kind=markdown → full markdown in `body` (headers/lists/fences OK — HUD renders them). ' +
    'To persist use save_result_panel (sticky specs/proposals/YYYY-MM-DD-name/; .html for mockups). ' +
    'Never call for small talk or plain spoken counts. clear removes all session panels.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 5_000,
  maxOutputBytes: 8_000,
};

/**
 * Deliver a Result HUD event once.
 * Prefer `onEvent` (chat NDJSON / in-turn voice stream). Fall back to
 * `store.emitEvent` only when there is no tool sink — never both, or a live
 * voice WS + typed chat would paint the same panel twice.
 */
export function emitResultPanelEvent(ctx: ToolContext, event: JarvisEvent): void {
  if (ctx.onEvent) {
    ctx.onEvent(event);
    return;
  }
  ctx.store.emitEvent(event);
}

export const presentResultTool: RegisteredTool<
  typeof PresentResultInputSchema,
  typeof PresentResultOutputSchema
> = {
  declaration: presentResultDeclaration,
  inputSchema: PresentResultInputSchema,
  outputSchema: PresentResultOutputSchema,
  async execute(input, ctx) {
    if (input.action === 'clear') {
      ctx.store.clearSessionResultPanels();
      emitResultPanelEvent(ctx, { type: 'result.panel.clear' });
      return { ok: true, action: 'clear', spokenHint: 'Result dock cleared.' };
    }
    if (!input.panel) {
      return { ok: false, action: 'show', error: 'panel_required' };
    }
    ctx.store.pushSessionResultPanel(input.panel);
    emitResultPanelEvent(ctx, { type: 'result.panel', panel: input.panel });
    return {
      ok: true,
      action: 'show',
      spokenHint: `Showing ${input.panel.kind}: ${input.panel.title}`,
    };
  },
};
