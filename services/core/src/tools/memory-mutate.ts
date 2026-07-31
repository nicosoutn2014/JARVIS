import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import type { RegisteredTool } from './types.js';

export const MemoryForgetInputSchema = z.object({
  id: z.string().uuid(),
  where: z.enum(['project', 'global']).default('project'),
});

export const MemoryForgetOutputSchema = z.object({
  forgotten: z.boolean(),
  id: z.string().uuid(),
});

export const memoryForgetDeclaration: ToolDeclaration = {
  name: 'memory_forget',
  description: 'Forget (soft-delete) a persistent memory by id. Requires user approval.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: 4_000,
};

export const memoryForgetTool: RegisteredTool<
  typeof MemoryForgetInputSchema,
  typeof MemoryForgetOutputSchema
> = {
  declaration: memoryForgetDeclaration,
  inputSchema: MemoryForgetInputSchema,
  outputSchema: MemoryForgetOutputSchema,
  async execute(input, ctx) {
    const mem = ctx.store.memory;
    if (!mem) throw new Error('Memory runtime unavailable');
    if (input.where === 'global') {
      const ok = mem.global.forget(input.id);
      if (ok) ctx.onEvent?.({ type: 'memory.forgotten', id: input.id });
      return { forgotten: ok, id: input.id };
    }
    await mem.ensureProject(ctx.project.rootPath);
    const ok = mem.project!.forget(input.id);
    if (ok) ctx.onEvent?.({ type: 'memory.forgotten', id: input.id });
    return { forgotten: ok, id: input.id };
  },
};

export const MemoryUpdateInputSchema = z.object({
  id: z.string().uuid(),
  where: z.enum(['project', 'global']).default('project'),
  content: z.string().min(1).max(8_000).optional(),
  status: z.enum(['active', 'pinned', 'archived']).optional(),
});

export const MemoryUpdateOutputSchema = z.object({
  updated: z.boolean(),
  memory: z
    .object({
      id: z.string().uuid(),
      content: z.string(),
      status: z.string(),
      source: z.string(),
    })
    .optional(),
});

export const memoryUpdateDeclaration: ToolDeclaration = {
  name: 'memory_update',
  description: 'Edit, pin, or archive a memory. Requires user approval.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: 16_000,
};

export const memoryUpdateTool: RegisteredTool<
  typeof MemoryUpdateInputSchema,
  typeof MemoryUpdateOutputSchema
> = {
  declaration: memoryUpdateDeclaration,
  inputSchema: MemoryUpdateInputSchema,
  outputSchema: MemoryUpdateOutputSchema,
  async execute(input, ctx) {
    const mem = ctx.store.memory;
    if (!mem) throw new Error('Memory runtime unavailable');
    const store =
      input.where === 'global'
        ? mem.global
        : (await mem.ensureProject(ctx.project.rootPath), mem.project!);
    const memory = store.update(input.id, {
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    });
    if (!memory) return { updated: false };
    ctx.onEvent?.({ type: 'memory.updated', memory });
    return {
      updated: true,
      memory: {
        id: memory.id,
        content: memory.content,
        status: memory.status,
        source: memory.source,
      },
    };
  },
};
