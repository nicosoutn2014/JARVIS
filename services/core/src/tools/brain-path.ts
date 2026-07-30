import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import type { RegisteredTool } from './types.js';

export const BrainPathInputSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  maxDepth: z.number().int().positive().max(30).default(12),
});

export const BrainPathOutputSchema = z.object({
  found: z.boolean(),
  path: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      path: z.string(),
    }),
  ),
});

export const brainPathDeclaration: ToolDeclaration = {
  name: 'brain_path',
  description: 'Shortest path between two brain notes (undirected BFS over non-broken edges).',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: 32_000,
};

export const brainPathTool: RegisteredTool<
  typeof BrainPathInputSchema,
  typeof BrainPathOutputSchema
> = {
  declaration: brainPathDeclaration,
  inputSchema: BrainPathInputSchema,
  outputSchema: BrainPathOutputSchema,
  async execute(input, ctx) {
    await Promise.resolve();
    const brain = ctx.store.brain;
    if (!brain) throw new Error('No brain indexed — confirm a brain root first');
    const from = brain.store.getNode(input.from);
    const to = brain.store.getNode(input.to);
    if (!from || !to) return { found: false, path: [] };
    const ids = brain.store.shortestPath(from.id, to.id, input.maxDepth);
    if (!ids) return { found: false, path: [] };
    const pathNodes = ids.map((id) => {
      const n = brain.store.getNode(id)!;
      // Announced in traversal order so the graph can animate along the route
      // rather than lighting the whole path at once.
      ctx.onEvent?.({ type: 'brain.node.read', node: n });
      return { id: n.id, title: n.title, path: n.path };
    });
    return { found: true, path: pathNodes };
  },
};
