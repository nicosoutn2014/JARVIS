import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { classifyCommand } from '@jarvis/permissions';
import { formatCommandPreview } from '../dev/spawn-argv.js';
import type { RegisteredTool } from './types.js';

export const StartServiceInputSchema = z.object({
  argv: z.array(z.string().min(1)).min(1).max(32),
});

export const StartServiceOutputSchema = z.object({
  id: z.string().uuid(),
  argv: z.array(z.string()),
  pid: z.number().int(),
  startedAt: z.string(),
  status: z.string(),
});

export const startServiceDeclaration: ToolDeclaration = {
  name: 'start_service',
  description:
    'Start a long-running project process (e.g. pnpm dev). Tracked in session only. Requires approval. Exact argv shown.',
  requiredLevel: 2,
  reversible: true,
  timeoutMs: 15_000,
  maxOutputBytes: 8_000,
};

export function previewStartService(input: unknown, cwd: string): string | undefined {
  const parsed = StartServiceInputSchema.safeParse(input);
  if (!parsed.success) return undefined;
  return `${formatCommandPreview(parsed.data.argv, cwd)}\n(long-running — use stop_service to terminate)`;
}

export const startServiceTool: RegisteredTool<
  typeof StartServiceInputSchema,
  typeof StartServiceOutputSchema
> = {
  declaration: startServiceDeclaration,
  inputSchema: StartServiceInputSchema,
  outputSchema: StartServiceOutputSchema,
  async execute(input, ctx) {
    await Promise.resolve();
    const classified = classifyCommand(input.argv);
    // Long-running services are often `pnpm run` / `pnpm dev` which are L2.
    // Hard-deny (tier 4) still blocks.
    if (classified.tier === 4) {
      throw new Error(classified.reason ?? 'Command denied');
    }
    const mgr = ctx.store.services;
    if (!mgr) throw new Error('Service manager unavailable');
    const started = mgr.start({ argv: input.argv, cwd: ctx.project.rootPath });
    return {
      id: started.id,
      argv: started.argv,
      pid: started.pid,
      startedAt: started.startedAt,
      status: started.status,
    };
  },
};

export const StopServiceInputSchema = z.object({
  id: z.string().uuid(),
});

export const StopServiceOutputSchema = z.object({
  id: z.string().uuid(),
  stopped: z.boolean(),
  status: z.string(),
  exitCode: z.number().nullable(),
});

export const stopServiceDeclaration: ToolDeclaration = {
  name: 'stop_service',
  description: 'Stop a previously started session service by id. Requires approval.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 15_000,
  maxOutputBytes: 4_000,
};

export const stopServiceTool: RegisteredTool<
  typeof StopServiceInputSchema,
  typeof StopServiceOutputSchema
> = {
  declaration: stopServiceDeclaration,
  inputSchema: StopServiceInputSchema,
  outputSchema: StopServiceOutputSchema,
  async execute(input, ctx) {
    await Promise.resolve();
    const mgr = ctx.store.services;
    if (!mgr) throw new Error('Service manager unavailable');
    const stopped = mgr.stop(input.id);
    if (!stopped) {
      return { id: input.id, stopped: false, status: 'not_found', exitCode: null };
    }
    return {
      id: stopped.id,
      stopped: true,
      status: stopped.status,
      exitCode: stopped.exitCode,
    };
  },
};

export const ReadServiceLogsInputSchema = z.object({
  id: z.string().uuid(),
  maxChars: z.number().int().positive().max(50_000).default(16_000),
});

export const ReadServiceLogsOutputSchema = z.object({
  id: z.string().uuid(),
  status: z.string(),
  logs: z.string(),
  argv: z.array(z.string()),
});

export const readServiceLogsDeclaration: ToolDeclaration = {
  name: 'read_service_logs',
  description: 'Read redacted stdout/stderr from a session-tracked service.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: 64_000,
};

export const readServiceLogsTool: RegisteredTool<
  typeof ReadServiceLogsInputSchema,
  typeof ReadServiceLogsOutputSchema
> = {
  declaration: readServiceLogsDeclaration,
  inputSchema: ReadServiceLogsInputSchema,
  outputSchema: ReadServiceLogsOutputSchema,
  async execute(input, ctx) {
    await Promise.resolve();
    const mgr = ctx.store.services;
    if (!mgr) throw new Error('Service manager unavailable');
    const got = mgr.readLogs(input.id, input.maxChars);
    if (!got) throw new Error(`Unknown service id ${input.id}`);
    return {
      id: got.service.id,
      status: got.service.status,
      logs: got.logs,
      argv: got.service.argv,
    };
  },
};
