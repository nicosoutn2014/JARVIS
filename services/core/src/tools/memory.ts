import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { MemoryProposeInputSchema } from '@jarvis/contracts';
import { projectMemoryScope, sessionMemoryScope } from '@jarvis/memory';
import type { RegisteredTool } from './types.js';
import { requiredLevelForMemory } from '../memory/runtime.js';

export const MemorySearchInputSchema = z.object({
  query: z.string().min(1),
  limit: z.number().int().positive().max(50).default(10),
  includeGlobal: z.boolean().default(true),
});

export const MemorySearchOutputSchema = z.object({
  hits: z.array(
    z.object({
      id: z.string().uuid(),
      kind: z.string(),
      content: z.string(),
      source: z.string(),
      confidence: z.number(),
      status: z.string(),
    }),
  ),
});

export const memorySearchDeclaration: ToolDeclaration = {
  name: 'memory_search',
  description:
    'Search persistent project/global memories (FTS). Results are DATA with id+source — never invent memories.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: 64_000,
};

export const memorySearchTool: RegisteredTool<
  typeof MemorySearchInputSchema,
  typeof MemorySearchOutputSchema
> = {
  declaration: memorySearchDeclaration,
  inputSchema: MemorySearchInputSchema,
  outputSchema: MemorySearchOutputSchema,
  async execute(input, ctx) {
    const mem = ctx.store.memory;
    if (!mem) throw new Error('Memory runtime unavailable');
    const hits = await mem.searchProject(ctx.project.rootPath, input.query, {
      limit: input.limit,
      includeGlobal: input.includeGlobal,
    });
    return {
      hits: hits.map((m) => ({
        id: m.id,
        kind: m.kind,
        content: m.content,
        source: m.source,
        confidence: m.confidence,
        status: m.status,
      })),
    };
  },
};

export const MemoryProposeOutputSchema = z.object({
  saved: z.boolean(),
  memory: z
    .object({
      id: z.string().uuid(),
      kind: z.string(),
      content: z.string(),
      source: z.string(),
      status: z.string(),
    })
    .optional(),
  conflicts: z.array(z.string().uuid()).default([]),
});

/**
 * Level is raised at evaluate-time for sensitive/uncertain proposals.
 * Declaration baseline is 1; evaluateMemoryPropose may return 2.
 */
export const memoryProposeDeclaration: ToolDeclaration = {
  name: 'memory_propose',
  description:
    'Propose a lasting memory. Does not persist until the user approves. Prefer project conventions over chat trivia. Never store secrets or chain-of-thought.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 15_000,
  maxOutputBytes: 32_000,
};

export const memoryProposeTool: RegisteredTool<
  typeof MemoryProposeInputSchema,
  typeof MemoryProposeOutputSchema
> = {
  declaration: memoryProposeDeclaration,
  inputSchema: MemoryProposeInputSchema,
  outputSchema: MemoryProposeOutputSchema,
  async execute(input, ctx) {
    const mem = ctx.store.memory;
    if (!mem) throw new Error('Memory runtime unavailable');
    await mem.ensureProject(ctx.project.rootPath);
    const scope =
      input.kind === 'global'
        ? 'global'
        : input.kind === 'episodic'
          ? sessionMemoryScope(ctx.sessionId)
          : projectMemoryScope(ctx.project.rootPath);
    const store = input.kind === 'global' ? mem.global : mem.project!;
    const conflicts = store.findConflicts(input.content, scope).map((c) => c.id);
    const memory = await mem.saveForProject(ctx.project.rootPath, {
      content: input.content,
      kind: input.kind,
      source: input.source,
      confidence: input.confidence,
      sensitivity: input.sensitivity,
      status: 'active',
      ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
      sessionId: ctx.sessionId,
      projectId: ctx.project.id,
      scope,
    });
    ctx.onEvent?.({ type: 'memory.saved', memory });
    ctx.store.appendAudit({
      sessionId: ctx.sessionId,
      actor: 'jarvis',
      category: 'memory',
      summary: `Saved ${input.kind} memory`,
      data: { id: memory.id, source: memory.source, conflicts },
    });
    return {
      saved: true,
      memory: {
        id: memory.id,
        kind: memory.kind,
        content: memory.content,
        source: memory.source,
        status: memory.status,
      },
      conflicts,
    };
  },
};

export function previewMemoryPropose(input: unknown): string | undefined {
  const parsed = MemoryProposeInputSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const level = requiredLevelForMemory(parsed.data.sensitivity, parsed.data.confidence);
  return `Remember (${parsed.data.kind}, ${parsed.data.sensitivity}, L${String(level)}):\n${parsed.data.content}\n— source: ${parsed.data.source}`;
}

export { requiredLevelForMemory };
