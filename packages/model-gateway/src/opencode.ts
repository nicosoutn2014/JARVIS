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

export interface OpenCodeProviderOptions {
  /** OpenAI-compatible base URL, e.g. https://opencode.ai/zen/go/v1 (no trailing slash needed). */
  baseUrl?: string;
  /** Bearer API key. Never logged. */
  apiKey: string;
}

/** OpenCode Go — subscription quotas (Kimi, DeepSeek Flash paid, …). */
export const OPENCODE_GO_BASE_URL = 'https://opencode.ai/zen/go/v1';
/** OpenCode Zen — pay-as-you-go + free models (`*-free`). */
export const OPENCODE_ZEN_BASE_URL = 'https://opencode.ai/zen/v1';
/**
 * Default when a profile has no `baseUrl`: Go subscription.
 * Override process-wide via OPENCODE_BASE_URL; per-profile via `ModelProfile.baseUrl`.
 */
export const DEFAULT_OPENCODE_BASE_URL = OPENCODE_GO_BASE_URL;

/**
 * Moonshot Kimi K2.* (incl. k2.7-code on OpenCode Go) rejects any temperature
 * other than 1. Force that for matching model ids; leave other models alone.
 */
export function resolveOpenCodeTemperature(model: string, profileTemperature: number): number {
  if (/kimi[-_]?k2/i.test(model)) return 1;
  return profileTemperature;
}

/** Transient gateway failures worth retrying (Go capacity / rate limits). */
export function isRetryableOpenCodeStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

const OPENCODE_HTTP_RETRIES = 3;
const OPENCODE_RETRY_BASE_MS = 800;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error('aborted'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface OpenAiMessage {
  role: string;
  content?: string | OpenAiContentPart[] | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string;
  /** DeepSeek V4 thinking mode — required on assistant turns after tool calls. */
  reasoning_content?: string;
}

interface StreamChoiceDelta {
  content?: string | null;
  /** Official DeepSeek / OpenCode Zen field. */
  reasoning_content?: string | null;
  /** Some gateways use `reasoning` instead. */
  reasoning?: string | null;
  tool_calls?: Array<{
    index: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  }>;
}

/**
 * DeepSeek V4 (incl. `*-free` on OpenCode Zen) enables thinking by default.
 * After a tool call, every subsequent request must echo `reasoning_content`
 * on those assistant messages or the upstream returns 400.
 */
export function needsDeepseekReasoningContent(model: string): boolean {
  return /deepseek/i.test(model);
}

function deltaReasoningText(delta: StreamChoiceDelta): string | undefined {
  if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
    return delta.reasoning_content;
  }
  if (typeof delta.reasoning === 'string' && delta.reasoning.length > 0) {
    return delta.reasoning;
  }
  return undefined;
}

interface StreamChunk {
  choices?: Array<{
    delta?: StreamChoiceDelta;
    /** Some gateways emit a full message on the terminal chunk. */
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: { message?: string } | string;
}

/**
 * Collapse consecutive `system` messages into one. Some OpenAI-compatible
 * gateways only honor the first system message, which would silently drop later
 * system context (project map / brain TOC / memory). Merging keeps all of it.
 */
function mergeSystemMessages(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of messages) {
    const prev = out[out.length - 1];
    if (m.role === 'system' && prev?.role === 'system' && !prev.toolCalls && !m.toolCalls) {
      out[out.length - 1] = {
        ...prev,
        content: `${prev.content}\n\n${m.content}`,
      };
      continue;
    }
    out.push(m);
  }
  return out;
}

/**
 * OpenCode Go / Kimi reject assistant turns with empty content
 * (`must not be empty`), including some paths where OpenAI allows `null`
 * alongside tool_calls. Always send a non-empty content string.
 */
export function assistantContentForOpenCode(
  content: string,
  hasToolCalls: boolean,
): string {
  if (content.trim() !== '') return content;
  // Tool-only turn: a single space keeps the schema happy without showing text.
  // Plain empty assistant (e.g. nudge scaffolding) needs a visible placeholder.
  return hasToolCalls ? ' ' : '(continuing)';
}

export function toOpenAiMessages(
  messages: ChatMessage[],
  options?: { roundTripReasoning?: boolean },
): OpenAiMessage[] {
  const roundTripReasoning = options?.roundTripReasoning === true;
  return mergeSystemMessages(messages).map((m) => {
    if (m.role === 'tool') {
      return {
        role: 'tool',
        content: m.content,
        // OpenAI requires tool_call_id to correlate the result with the call.
        ...(m.toolCallId !== undefined ? { tool_call_id: m.toolCallId } : {}),
        ...(m.name !== undefined ? { name: m.name } : {}),
      };
    }
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: assistantContentForOpenCode(m.content, true),
        tool_calls: m.toolCalls.map((c) => ({
          id: c.id,
          type: 'function' as const,
          function: {
            name: c.name,
            // OpenAI expects arguments as a JSON *string*.
            arguments:
              typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments ?? {}),
          },
        })),
        // Empty string satisfies the presence check when the stream never
        // emitted reasoning (or capture missed it); prefer captured text.
        ...(roundTripReasoning ? { reasoning_content: m.reasoningContent ?? '' } : {}),
      };
    }
    if (m.role === 'assistant') {
      return {
        role: 'assistant',
        content: assistantContentForOpenCode(m.content, false),
        ...(roundTripReasoning && m.reasoningContent !== undefined
          ? { reasoning_content: m.reasoningContent }
          : {}),
      };
    }
    if (m.role === 'user' && m.images && m.images.length > 0) {
      const text = m.content.trim() === '' ? 'Please look at the attached image(s).' : m.content;
      return {
        role: 'user',
        content: [
          { type: 'text', text },
          ...m.images.map((img) => ({
            type: 'image_url' as const,
            image_url: { url: `data:${img.mime};base64,${img.data}` },
          })),
        ],
      };
    }
    return { role: m.role, content: m.content };
  });
}

function parseToolArguments(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === '') return {};
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return { raw };
  }
}

function mapFinishReason(reason: string | null | undefined): 'stop' | 'tool_calls' | 'length' {
  if (reason === 'tool_calls' || reason === 'function_call') return 'tool_calls';
  if (reason === 'length') return 'length';
  return 'stop';
}

/**
 * OpenAI-compatible provider (OpenCode Zen, and any other OpenAI-shaped
 * gateway). Streams Chat Completions with tool calling. Unlike the local
 * Ollama path, requests here leave the machine — enabled only by explicit env.
 */
export class OpenCodeProvider implements ModelProvider {
  readonly id = 'opencode';
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(options: OpenCodeProviderOptions) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_OPENCODE_BASE_URL).replace(/\/$/, '');
    this.apiKey = options.apiKey;
  }

  /** Profile `baseUrl` wins (Zen free vs Go); else constructor / OPENCODE_BASE_URL default. */
  private endpointFor(profile: ModelProfile): string {
    const fromProfile = profile.baseUrl?.trim();
    if (fromProfile) return fromProfile.replace(/\/$/, '');
    return this.baseUrl;
  }

  async health(profile: ModelProfile): Promise<ModelHealth> {
    const checkedAt = new Date().toISOString();
    const started = Date.now();
    const baseUrl = this.endpointFor(profile);
    try {
      const res = await fetch(`${baseUrl}/models`, {
        headers: { authorization: `Bearer ${this.apiKey}` },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        return {
          ok: false,
          provider: this.id,
          model: profile.model,
          latencyMs: Date.now() - started,
          error: `OpenCode returned HTTP ${res.status} (check OPENCODE_API_KEY / OPENCODE_BASE_URL / profile.baseUrl)`,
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
        error: err instanceof Error ? err.message : 'OpenCode unreachable',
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
    const baseUrl = this.endpointFor(profile);

    const roundTripReasoning = needsDeepseekReasoningContent(profile.model);
    const body = {
      model: profile.model,
      messages: toOpenAiMessages(request.messages, { roundTripReasoning }),
      stream: true,
      stream_options: { include_usage: true },
      temperature: resolveOpenCodeTemperature(profile.model, profile.temperature),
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

    // Accumulate streamed tool-call fragments by their choice index.
    const toolAccum = new Map<number, { id?: string; name?: string; args: string }>();
    const emittedToolIds = new Set<number>();
    let promptTokens: number | undefined;
    let completionTokens: number | undefined;
    let totalTokens: number | undefined;
    let finishReason: 'stop' | 'tool_calls' | 'length' | 'cancel' | 'error' = 'stop';

    const flushToolCalls = (): ChatEvent[] => {
      const out: ChatEvent[] = [];
      for (const [index, acc] of toolAccum) {
        if (emittedToolIds.has(index) || !acc.name) continue;
        emittedToolIds.add(index);
        const call: ModelToolCall = {
          id: acc.id ?? `call_${randomUUID()}`,
          name: acc.name,
          arguments: parseToolArguments(acc.args),
        };
        out.push({ type: 'tool_call', call });
        finishReason = 'tool_calls';
      }
      return out;
    };

    try {
      const payload = JSON.stringify(body);
      let res: Response | undefined;
      let lastStatus = 0;
      let lastBody = '';
      for (let attempt = 0; attempt <= OPENCODE_HTTP_RETRIES; attempt++) {
        if (controller.signal.aborted) break;
        res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${this.apiKey}`,
          },
          body: payload,
          signal: controller.signal,
        });
        if (res.ok && res.body) break;
        lastStatus = res.status;
        lastBody = await res.text().catch(() => '');
        const retryable = isRetryableOpenCodeStatus(res.status);
        if (!retryable || attempt === OPENCODE_HTTP_RETRIES) {
          const hint =
            res.status === 503 || res.status === 429
              ? ' (transient Go capacity/rate-limit after retries — try again shortly)'
              : '';
          yield {
            type: 'error',
            code: 'opencode_http',
            message:
              `OpenCode chat failed (${String(res.status)}) after ${String(attempt + 1)} attempt(s)` +
              ` ~${String(Math.round(payload.length / 1024))}KB: ${lastBody.slice(0, 300)}${hint}`,
          };
          yield { type: 'done', finishReason: 'error' };
          return;
        }
        const delay = OPENCODE_RETRY_BASE_MS * 2 ** attempt;
        await sleep(delay, controller.signal);
      }

      if (!res?.ok || !res.body) {
        yield {
          type: 'error',
          code: 'opencode_http',
          message: `OpenCode chat failed (${String(lastStatus)}): ${lastBody.slice(0, 400)}`,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const readResult = (await reader.read()) as { done: boolean; value?: Uint8Array };
        if (readResult.done) break;
        buffer += decoder.decode(readResult.value ?? new Uint8Array(), { stream: true });
        // SSE frames are separated by blank lines; each has one or more `data:` lines.
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (line === '' || !line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;

          let chunk: StreamChunk;
          try {
            chunk = JSON.parse(payload) as StreamChunk;
          } catch {
            continue;
          }
          if (chunk.error) {
            const message =
              typeof chunk.error === 'string' ? chunk.error : (chunk.error.message ?? 'stream error');
            yield { type: 'error', code: 'opencode_stream', message };
            finishReason = 'error';
            continue;
          }

          if (chunk.usage) {
            if (chunk.usage.prompt_tokens !== undefined) promptTokens = chunk.usage.prompt_tokens;
            if (chunk.usage.completion_tokens !== undefined)
              completionTokens = chunk.usage.completion_tokens;
            if (chunk.usage.total_tokens !== undefined) totalTokens = chunk.usage.total_tokens;
          }

          const choice = chunk.choices?.[0];
          if (!choice) continue;
          const delta = choice.delta;
          if (delta?.content) {
            yield { type: 'text.delta', text: delta.content };
          }
          const reasoning = delta ? deltaReasoningText(delta) : undefined;
          if (reasoning !== undefined) {
            yield { type: 'reasoning.delta', text: reasoning };
          } else if (choice.message) {
            const fromMessage = deltaReasoningText(choice.message);
            if (fromMessage !== undefined) {
              yield { type: 'reasoning.delta', text: fromMessage };
            }
          }
          if (delta?.tool_calls) {
            for (const tc of delta.tool_calls) {
              const acc = toolAccum.get(tc.index) ?? { args: '' };
              if (tc.id) acc.id = tc.id;
              if (tc.function?.name) acc.name = tc.function.name;
              if (tc.function?.arguments) acc.args += tc.function.arguments;
              toolAccum.set(tc.index, acc);
            }
          }
          if (choice.finish_reason) {
            const reason = mapFinishReason(choice.finish_reason);
            // Emit any completed tool calls as soon as the model signals them.
            for (const ev of flushToolCalls()) yield ev;
            if (reason === 'length') finishReason = 'length';
            else if (emittedToolIds.size === 0 && reason === 'stop') finishReason = 'stop';
          }
        }
      }

      // Safety net: emit any tool calls that never got an explicit finish_reason.
      for (const ev of flushToolCalls()) yield ev;

      const total =
        totalTokens ??
        (promptTokens !== undefined && completionTokens !== undefined
          ? promptTokens + completionTokens
          : undefined);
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
      const message = err instanceof Error ? err.message : 'Unknown OpenCode error';
      yield { type: 'error', code: 'opencode_error', message };
      yield { type: 'done', finishReason: 'error' };
    } finally {
      clearTimeout(timer);
      options.signal.removeEventListener('abort', onAbort);
      controller.abort();
    }
  }
}
