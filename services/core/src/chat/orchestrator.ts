import type { ChatEvent, ChatMessage, JarvisEvent, ModelProfile } from '@jarvis/contracts';
import type { ModelProvider } from '@jarvis/model-gateway';
import type { PermissionEngine } from '@jarvis/permissions';
import type { Project } from '@jarvis/contracts';
import { formatMemoriesForPrompt } from '@jarvis/memory';
import type { CoreStore } from '../store.js';
import { getAgentDefinition } from '../harness/registry.js';
import { loadAgentPrompt } from '../agents/load.js';
import { invokeTool, listToolDeclarations } from '../tools/registry.js';
import { buildProjectContext } from './system-prompt.js';
import { modelToolDefinitions } from './tool-schemas.js';

export type StreamChatEvent =
  | { type: 'status'; message: string }
  | { type: 'text.delta'; text: string }
  | Extract<
      JarvisEvent,
      | { type: 'tool.called' }
      | { type: 'tool.completed' }
      | { type: 'audit.logged' }
      | { type: 'permission.requested' }
      | { type: 'permission.resolved' }
      | { type: 'permission.receipt' }
      // Needed by the 3D graph: these say which notes a question actually
      // touched, so the UI can highlight the real retrieval path.
      | { type: 'brain.node.read' }
      | { type: 'brain.indexed' }
      | { type: 'brain.invalidated' }
      | { type: 'memory.proposed' }
      | { type: 'memory.saved' }
      | { type: 'memory.updated' }
      | { type: 'memory.forgotten' }
    >
  | {
      type: 'model.usage';
      promptTokens?: number;
      completionTokens?: number;
      totalTokens?: number;
      latencyMs?: number;
    }
  | { type: 'error'; code: string; message: string }
  | { type: 'done'; finishReason: string };

export interface RunChatOptions {
  project: Project;
  sessionId: string;
  store: CoreStore;
  provider: ModelProvider;
  profile: ModelProfile;
  userMessage: string;
  history?: ChatMessage[];
  signal: AbortSignal;
  maxToolRounds?: number;
  permissions?: PermissionEngine;
  /** When set, only these tools are advertised and enforced in invokeTool. */
  allowedTools?: readonly string[];
  /** Agent whose system prompt to load (default jarvis). */
  agentId?: string;
}

function isStreamableJarvisEvent(ev: JarvisEvent): ev is Extract<StreamChatEvent, JarvisEvent> {
  return (
    ev.type === 'tool.called' ||
    ev.type === 'tool.completed' ||
    ev.type === 'audit.logged' ||
    ev.type === 'permission.requested' ||
    ev.type === 'permission.resolved' ||
    ev.type === 'permission.receipt' ||
    ev.type === 'brain.node.read' ||
    ev.type === 'brain.indexed' ||
    ev.type === 'brain.invalidated' ||
    ev.type === 'memory.proposed' ||
    ev.type === 'memory.saved' ||
    ev.type === 'memory.updated' ||
    ev.type === 'memory.forgotten'
  );
}

/**
 * Jarvis chat loop: model proposes → orchestrator executes tools → model continues.
 * Model output never executes tools. Gated tools pause for user approval.
 */
export async function* runChat(options: RunChatOptions): AsyncIterable<StreamChatEvent> {
  const maxRounds = options.maxToolRounds ?? 4;
  const agentId = options.agentId ?? 'jarvis';
  const agent = getAgentDefinition(agentId);
  const allowedTools = options.allowedTools ?? agent.allowedTools;
  const allowedSet = new Set(allowedTools);
  const declarations = listToolDeclarations().filter((d) => allowedSet.has(d.name));
  const tools = modelToolDefinitions(declarations);
  const prompt = loadAgentPrompt(agentId);
  const messages: ChatMessage[] = [
    { role: 'system', content: prompt.body },
    {
      role: 'system',
      content: buildProjectContext(options.project.displayName, options.project.rootPath),
    },
  ];

  // Inject retrieved persistent memories as DATA (after project context, before history).
  if (options.store.memory) {
    try {
      const memories = await options.store.memory.searchProject(
        options.project.rootPath,
        options.userMessage,
        { limit: 8, includeGlobal: true },
      );
      const block = formatMemoriesForPrompt(memories);
      if (block) {
        messages.push({ role: 'system', content: block });
      }
    } catch {
      // Memory retrieval must never block chat.
    }
  }

  messages.push(...(options.history ?? []), { role: 'user', content: options.userMessage });

  yield { type: 'status', message: 'Contacting local model…' };
  const chatStarted = Date.now();

  for (let round = 0; round < maxRounds; round++) {
    if (options.signal.aborted) {
      yield { type: 'error', code: 'cancelled', message: 'Cancelled' };
      yield { type: 'done', finishReason: 'cancel' };
      return;
    }

    const pendingToolCalls: Array<{ id: string; name: string; arguments: unknown }> = [];
    let assistantText = '';
    let finishReason = 'stop';
    const roundStarted = Date.now();
    yield {
      type: 'status',
      message: round === 0 ? 'Generating…' : `Tool round ${round + 1}…`,
    };

    for await (const event of options.provider.chat(
      {
        profileId: options.profile.id,
        messages,
        tools,
        timeoutMs: options.profile.timeoutMs,
      },
      options.profile,
      { signal: options.signal },
    )) {
      const mapped = mapProviderEvent(event);
      if (mapped) yield mapped;
      if (event.type === 'text.delta') assistantText += event.text;
      else if (event.type === 'tool_call') {
        pendingToolCalls.push({
          id: event.call.id,
          name: event.call.name,
          arguments: event.call.arguments,
        });
      } else if (event.type === 'done') finishReason = event.finishReason;
    }

    if (pendingToolCalls.length === 0) {
      options.store.appendAudit({
        sessionId: options.sessionId,
        actor: 'jarvis',
        category: 'model',
        summary: `Chat finished (${finishReason})`,
        data: {
          profileId: options.profile.id,
          promptVersion: `${prompt.id}@${String(prompt.version)}`,
          round: round + 1,
          roundMs: Date.now() - roundStarted,
          totalMs: Date.now() - chatStarted,
          think: options.profile.think,
        },
      });
      yield { type: 'done', finishReason };
      return;
    }

    messages.push({
      role: 'assistant',
      content: assistantText,
      toolCalls: pendingToolCalls.map((c) => ({
        id: c.id,
        name: c.name,
        arguments: c.arguments,
      })),
    });

    for (const call of pendingToolCalls) {
      const buffer: StreamChatEvent[] = [];
      let wake: (() => void) | undefined;
      let finished = false;
      let invokedResult: Awaited<ReturnType<typeof invokeTool>> | undefined;

      const resultPromise = invokeTool({
        toolName: call.name,
        input: call.arguments,
        project: options.project,
        sessionId: options.sessionId,
        store: options.store,
        allowedTools,
        ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
        onEvent: (ev) => {
          if (isStreamableJarvisEvent(ev)) {
            buffer.push(ev);
            wake?.();
          }
        },
      }).then((r) => {
        invokedResult = r;
        finished = true;
        wake?.();
        return r;
      });

      while (!finished || buffer.length > 0) {
        if (buffer.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          wake = undefined;
          continue;
        }
        yield buffer.shift()!;
      }
      await resultPromise;
      const invoked = invokedResult!;
      const resultPayload =
        invoked.result.status === 'ok'
          ? JSON.stringify(invoked.result.output)
          : JSON.stringify({
              status: invoked.result.status,
              error: invoked.result.error,
            });
      messages.push({
        role: 'tool',
        content: truncate(resultPayload, options.profile.maxContextChars),
        toolCallId: call.id,
        name: call.name,
      });
    }
  }

  yield {
    type: 'error',
    code: 'max_tool_rounds',
    message: `Stopped after ${maxRounds} tool rounds`,
  };
  yield { type: 'done', finishReason: 'error' };
}

function mapProviderEvent(event: ChatEvent): StreamChatEvent | null {
  switch (event.type) {
    case 'text.delta':
      return { type: 'text.delta', text: event.text };
    case 'usage':
      return {
        type: 'model.usage',
        ...(event.promptTokens !== undefined ? { promptTokens: event.promptTokens } : {}),
        ...(event.completionTokens !== undefined
          ? { completionTokens: event.completionTokens }
          : {}),
        ...(event.totalTokens !== undefined ? { totalTokens: event.totalTokens } : {}),
        ...(event.latencyMs !== undefined ? { latencyMs: event.latencyMs } : {}),
      };
    case 'error':
      return { type: 'error', code: event.code, message: event.message };
    case 'tool_call':
    case 'done':
      return null;
    default:
      return null;
  }
}

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + '\n…[truncated]';
}
