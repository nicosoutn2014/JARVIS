import { randomUUID } from 'node:crypto';
import type {
  ChatEvent,
  ChatMessage,
  ChatRequest,
  ModelHealth,
  ModelProfile,
  ModelToolCall,
} from '@jarvis/contracts';
import type { ChatOptions, ModelProvider } from './provider.js';

export interface OllamaProviderOptions {
  /** Base URL for the Ollama HTTP API. */
  baseUrl?: string;
}

interface OllamaMessage {
  role: string;
  content?: string;
  tool_calls?: Array<{
    id?: string;
    function: { name: string; arguments: unknown };
  }>;
  tool_name?: string;
}

interface OllamaChatChunk {
  message?: {
    role?: string;
    content?: string;
    thinking?: string;
    tool_calls?: Array<{
      id?: string;
      function?: { name?: string; arguments?: unknown };
    }>;
  };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

function toOllamaMessages(messages: ChatMessage[]): OllamaMessage[] {
  return messages.map((m) => {
    if (m.role === 'tool') {
      return {
        role: 'tool',
        content: m.content,
        ...(m.name !== undefined ? { tool_name: m.name } : {}),
      };
    }
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: m.content,
        tool_calls: m.toolCalls.map((c) => ({
          id: c.id,
          function: { name: c.name, arguments: c.arguments },
        })),
      };
    }
    return { role: m.role, content: m.content };
  });
}

function parseToolArguments(raw: unknown): unknown {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return { raw };
    }
  }
  return raw ?? {};
}

export class OllamaProvider implements ModelProvider {
  readonly id = 'ollama';
  private readonly baseUrl: string;

  constructor(options: OllamaProviderOptions = {}) {
    this.baseUrl = (options.baseUrl ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
  }

  async health(profile: ModelProfile): Promise<ModelHealth> {
    const checkedAt = new Date().toISOString();
    const started = Date.now();
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) {
        return {
          ok: false,
          provider: this.id,
          model: profile.model,
          latencyMs: Date.now() - started,
          error: `Ollama returned HTTP ${res.status}`,
          checkedAt,
        };
      }
      const body = (await res.json()) as { models?: Array<{ name: string }> };
      const names = (body.models ?? []).map((m) => m.name);
      const present = names.some(
        (n) =>
          n === profile.model || n.startsWith(`${profile.model}:`) || n.startsWith(profile.model),
      );
      if (!present) {
        return {
          ok: false,
          provider: this.id,
          model: profile.model,
          latencyMs: Date.now() - started,
          error: `Model ${profile.model} not found locally. Run: ollama pull ${profile.model}`,
          checkedAt,
        };
      }
      return {
        ok: true,
        provider: this.id,
        model: profile.model,
        latencyMs: Date.now() - started,
        checkedAt,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        provider: this.id,
        model: profile.model,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'Ollama unreachable',
        checkedAt,
      };
    }
  }

  async *chat(
    request: ChatRequest,
    profile: ModelProfile,
    options: ChatOptions,
  ): AsyncIterable<ChatEvent> {
    const started = Date.now();
    const timeoutMs = request.timeoutMs ?? profile.timeoutMs;
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    options.signal.addEventListener('abort', onAbort);
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const body = {
      model: profile.model,
      messages: toOllamaMessages(request.messages),
      stream: true,
      think: profile.think,
      keep_alive: profile.keepAlive,
      options: { temperature: profile.temperature, num_ctx: profile.numCtx },
      ...(profile.supportsTools && request.tools.length > 0
        ? {
            tools: request.tools.map((t) => ({
              type: 'function',
              function: {
                name: t.name,
                description: t.description,
                parameters: t.parameters,
              },
            })),
          }
        : {}),
    };

    try {
      const res = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => '');
        yield {
          type: 'error',
          code: 'ollama_http',
          message: `Ollama chat failed (${res.status}): ${text.slice(0, 400)}`,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const emittedToolIds = new Set<string>();
      let promptTokens: number | undefined;
      let completionTokens: number | undefined;
      let finishReason: 'stop' | 'tool_calls' | 'length' | 'cancel' | 'error' = 'stop';

      while (true) {
        const readResult = (await reader.read()) as {
          done: boolean;
          value?: Uint8Array;
        };
        if (readResult.done) break;
        buffer += decoder.decode(readResult.value ?? new Uint8Array(), { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed === '') continue;
          let chunk: OllamaChatChunk;
          try {
            chunk = JSON.parse(trimmed) as OllamaChatChunk;
          } catch {
            continue;
          }
          if (chunk.error) {
            yield { type: 'error', code: 'ollama_stream', message: chunk.error };
            finishReason = 'error';
            continue;
          }
          const content = chunk.message?.content;
          if (content) {
            yield { type: 'text.delta', text: content };
          }
          // Ignore message.thinking when think=true — we do not surface CoT.
          const toolCalls = chunk.message?.tool_calls;
          if (toolCalls) {
            for (const tc of toolCalls) {
              const name = tc.function?.name;
              if (!name) continue;
              const id = tc.id ?? `call_${randomUUID()}`;
              if (emittedToolIds.has(id)) continue;
              emittedToolIds.add(id);
              const call: ModelToolCall = {
                id,
                name,
                arguments: parseToolArguments(tc.function?.arguments),
              };
              yield { type: 'tool_call', call };
              finishReason = 'tool_calls';
            }
          }
          if (chunk.done) {
            if (chunk.prompt_eval_count !== undefined) promptTokens = chunk.prompt_eval_count;
            if (chunk.eval_count !== undefined) completionTokens = chunk.eval_count;
            if (chunk.done_reason === 'length') finishReason = 'length';
            else if (emittedToolIds.size > 0) finishReason = 'tool_calls';
            else if (chunk.done_reason === 'stop' || chunk.done_reason === undefined) {
              if (emittedToolIds.size === 0) finishReason = 'stop';
            }
          }
        }
      }

      const total =
        promptTokens !== undefined && completionTokens !== undefined
          ? promptTokens + completionTokens
          : undefined;
      yield {
        type: 'usage',
        ...(promptTokens !== undefined ? { promptTokens } : {}),
        ...(completionTokens !== undefined ? { completionTokens } : {}),
        ...(total !== undefined ? { totalTokens: total } : {}),
        latencyMs: Date.now() - started,
      };
      yield { type: 'done', finishReason };
    } catch (err: unknown) {
      if (controller.signal.aborted || options.signal.aborted) {
        yield { type: 'error', code: 'cancelled', message: 'Request cancelled or timed out' };
        yield { type: 'done', finishReason: 'cancel' };
        return;
      }
      const message = err instanceof Error ? err.message : 'Unknown Ollama error';
      yield { type: 'error', code: 'ollama_error', message };
      yield { type: 'done', finishReason: 'error' };
    } finally {
      clearTimeout(timer);
      options.signal.removeEventListener('abort', onAbort);
      // Also abort when the consumer finalizes this generator early (a `break`
      // in its for-await), which never resumes the read loop. Without this the
      // HTTP request to Ollama would be left dangling and the model would keep
      // generating for a request nobody is listening to. On the success path
      // the body is already fully consumed, so this is a no-op.
      controller.abort();
    }
  }
}
