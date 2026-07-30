import { randomUUID } from 'node:crypto';
import type { JarvisEvent, ToolCall, ToolDeclaration, ToolResult } from '@jarvis/contracts';
import { ToolCallSchema, ToolResultSchema } from '@jarvis/contracts';
import { isSandboxError } from '@jarvis/project-sandbox';
import type { Project } from '@jarvis/contracts';
import type { CoreStore } from '../store.js';
import { listFilesTool } from './list-files.js';
import { readFileTool } from './read-file.js';
import { searchTextTool } from './search-text.js';
import type { AnyRegisteredTool, ToolInvokeResult } from './types.js';

export const toolRegistry: ReadonlyMap<string, AnyRegisteredTool> = new Map(
  [listFilesTool, readFileTool, searchTextTool].map((t) => [t.declaration.name, t]),
);

function truncateOutput(
  output: unknown,
  maxBytes: number,
): { output: unknown; truncated: boolean } {
  const serialized = JSON.stringify(output);
  if (serialized === undefined) return { output, truncated: false };
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes <= maxBytes) return { output, truncated: false };
  return {
    output: {
      truncated: true,
      reason: 'maxOutputBytes exceeded',
      preview: serialized.slice(0, Math.min(2000, maxBytes)),
    },
    truncated: true,
  };
}

function mapError(err: unknown): {
  status: ToolResult['status'];
  error: string;
  security: boolean;
} {
  if (err instanceof Error && err.message === 'cancelled') {
    return { status: 'cancelled', error: 'Tool invocation cancelled', security: false };
  }
  if (err instanceof Error && err.message === 'binary_file') {
    return {
      status: 'error',
      error: 'File appears to be binary and cannot be read as text',
      security: false,
    };
  }
  if (isSandboxError(err)) {
    const security = err.code === 'escape' || err.code === 'invalid';
    return { status: 'error', error: err.message, security };
  }
  if (err instanceof Error) {
    return { status: 'error', error: err.message, security: false };
  }
  return { status: 'error', error: 'Unknown tool error', security: false };
}

export async function invokeTool(options: {
  toolName: string;
  input: unknown;
  project: Project;
  sessionId: string;
  store: CoreStore;
}): Promise<ToolInvokeResult> {
  const { toolName, input, project, sessionId, store } = options;
  const events: JarvisEvent[] = [];
  const tool = toolRegistry.get(toolName);

  const call: ToolCall = ToolCallSchema.parse({
    id: randomUUID(),
    sessionId,
    toolName,
    input,
    requestedAt: new Date().toISOString(),
  });
  events.push({ type: 'tool.called', call });

  const started = Date.now();

  if (!tool) {
    const result = ToolResultSchema.parse({
      toolCallId: call.id,
      status: 'error',
      error: `Unknown tool: ${toolName}`,
      durationMs: Date.now() - started,
      truncated: false,
    });
    events.push({ type: 'tool.completed', result });
    store.appendAudit({
      sessionId,
      actor: 'system',
      category: 'tool',
      summary: `Unknown tool ${toolName}`,
      data: { toolCallId: call.id },
    });
    return { call, result, events };
  }

  const parsed = tool.inputSchema.safeParse(input);
  if (!parsed.success) {
    const result = ToolResultSchema.parse({
      toolCallId: call.id,
      status: 'error',
      error: `Invalid input: ${parsed.error.message}`,
      durationMs: Date.now() - started,
      truncated: false,
    });
    events.push({ type: 'tool.completed', result });
    store.appendAudit({
      sessionId,
      actor: 'system',
      category: 'tool',
      summary: `Invalid input for ${toolName}`,
      data: { toolCallId: call.id },
    });
    return { call, result, events };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), tool.declaration.timeoutMs);

  try {
    const rawOutput = await Promise.race([
      tool.execute(parsed.data, {
        project,
        sessionId,
        store,
        signal: controller.signal,
      }),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => {
          reject(new Error('timeout'));
        });
      }),
    ]);

    const validated = tool.outputSchema.parse(rawOutput);
    const { output, truncated } = truncateOutput(validated, tool.declaration.maxOutputBytes);
    const result = ToolResultSchema.parse({
      toolCallId: call.id,
      status: 'ok',
      output,
      durationMs: Date.now() - started,
      truncated,
    });
    events.push({ type: 'tool.completed', result });
    const audit = store.appendAudit({
      sessionId,
      actor: 'jarvis',
      category: 'tool',
      summary: `${toolName} ok`,
      data: { toolCallId: call.id, truncated },
    });
    events.push({ type: 'audit.logged', entry: audit });
    return { call, result, events };
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'timeout') {
      const result = ToolResultSchema.parse({
        toolCallId: call.id,
        status: 'timeout',
        error: `Tool timed out after ${tool.declaration.timeoutMs}ms`,
        durationMs: Date.now() - started,
        truncated: false,
      });
      events.push({ type: 'tool.completed', result });
      const audit = store.appendAudit({
        sessionId,
        actor: 'system',
        category: 'tool',
        summary: `${toolName} timeout`,
        data: { toolCallId: call.id },
      });
      events.push({ type: 'audit.logged', entry: audit });
      return { call, result, events };
    }

    const mapped = mapError(err);
    const result = ToolResultSchema.parse({
      toolCallId: call.id,
      status: mapped.status,
      error: mapped.error,
      durationMs: Date.now() - started,
      truncated: false,
    });
    events.push({ type: 'tool.completed', result });
    const audit = store.appendAudit({
      sessionId,
      actor: 'system',
      category: mapped.security ? 'security' : 'tool',
      summary: mapped.security
        ? `Blocked ${toolName}: ${mapped.error}`
        : `${toolName} ${mapped.status}`,
      data: { toolCallId: call.id, error: mapped.error },
    });
    events.push({ type: 'audit.logged', entry: audit });
    return { call, result, events };
  } finally {
    clearTimeout(timer);
  }
}

export function listToolDeclarations(): ToolDeclaration[] {
  return [...toolRegistry.values()].map((t) => t.declaration);
}
