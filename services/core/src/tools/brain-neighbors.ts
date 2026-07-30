import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import type { RegisteredTool } from './types.js';

export const BrainNeighborsInputSchema = z.object({
  query: z.string().min(1),
});

export const BrainNeighborsOutputSchema = z.object({
  found: z.boolean(),
  nodeId: z.string().optional(),
  outbound: z.array(
    z.object({
      target: z.string().nullable(),
      targetRef: z.string(),
      type: z.string(),
      broken: z.boolean(),
      ambiguous: z.boolean(),
    }),
  ),
  inbound: z.array(
    z.object({
      source: z.string(),
      targetRef: z.string(),
      type: z.string(),
      broken: z.boolean(),
    }),
  ),
});

export const brainNeighborsDeclaration: ToolDeclaration = {
  name: 'brain_neighbors',
  description: 'List inbound and outbound graph neighbors for a brain note.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: 64_000,
};

export const brainNeighborsTool: RegisteredTool<
  typeof BrainNeighborsInputSchema,
  typeof BrainNeighborsOutputSchema
> = {
  declaration: brainNeighborsDeclaration,
  inputSchema: BrainNeighborsInputSchema,
  outputSchema: BrainNeighborsOutputSchema,
  async execute(input, ctx) {
    await Promise.resolve();
    const brain = ctx.store.brain;
    if (!brain) throw new Error('No brain indexed — confirm a brain root first');
    const node = brain.store.getNode(input.query);
    if (!node) return { found: false, outbound: [], inbound: [] };
    ctx.onEvent?.({ type: 'brain.node.read', node });
    const { outbound, inbound } = brain.store.neighbors(node.id);
    return {
      found: true,
      nodeId: node.id,
      outbound: outbound.map((e) => ({
        target: e.target,
        targetRef: e.targetRef,
        type: e.type,
        broken: e.broken,
        ambiguous: e.ambiguous,
      })),
      inbound: inbound.map((e) => ({
        source: e.source,
        targetRef: e.targetRef,
        type: e.type,
        broken: e.broken,
      })),
    };
  },
};
