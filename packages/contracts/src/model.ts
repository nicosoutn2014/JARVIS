import { z } from 'zod';
import { ChatAttachmentRefSchema } from './attachments.js';

/** Configurable profile — never hardcode model ids in call sites. */
export const ModelProfileSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  /** Provider-specific model identifier, e.g. "qwen3:8b". */
  model: z.string().min(1),
  provider: z.enum(['ollama', 'mock', 'opencode']),
  /**
   * Optional OpenAI-compatible gateway URL for this profile (OpenCode Go vs Zen).
   * When set, overrides the process default OPENCODE_BASE_URL for that chat/health call.
   */
  baseUrl: z.string().url().optional(),
  temperature: z.number().min(0).max(2).default(0.2),
  /** Soft context budget in characters for retrieved file content. */
  maxContextChars: z.number().int().positive().default(24_000),
  timeoutMs: z.number().int().positive().default(120_000),
  supportsTools: z.boolean().default(true),
  /** OpenAI-style image_url parts. Off for text-only models (Kimi code, DeepSeek Flash). */
  supportsVision: z.boolean().default(false),
  /**
   * Qwen3-style reasoning. Off by default for interactive latency;
   * enable only when quality needs the thinking trace.
   */
  think: z.boolean().default(false),
  /** Ollama keep_alive duration string, e.g. "30m". */
  keepAlive: z.string().min(1).default('30m'),
  /**
   * Context window in tokens, sent to the provider as num_ctx. Providers
   * default this low (Ollama: 4096) and silently truncate anything longer,
   * which can drop retrieved content — or the system prompt — mid-request.
   * Master plan §13.1 targets an effective 8K–16K on 16 GB of unified memory;
   * larger values grow the KV cache and the resident footprint.
   */
  numCtx: z.number().int().min(2048).max(131_072).default(8192),
});

export const ModelHealthSchema = z.object({
  ok: z.boolean(),
  provider: z.string().min(1),
  model: z.string().optional(),
  latencyMs: z.number().nonnegative().optional(),
  error: z.string().optional(),
  checkedAt: z.iso.datetime(),
});

export const ChatRoleSchema = z.enum(['system', 'user', 'assistant', 'tool']);

export const ModelToolDefinitionSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  /** JSON Schema object describing tool arguments (provider-facing). */
  parameters: z.record(z.string(), z.unknown()),
});

/** A tool call *proposed* by the model — never executed directly. */
export const ModelToolCallSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  arguments: z.unknown(),
});

export const ChatImagePartSchema = z.object({
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  data: z.string().min(1),
  name: z.string().min(1).max(240).optional(),
});

export const ChatMessageSchema = z.object({
  role: ChatRoleSchema,
  content: z.string().default(''),
  toolCallId: z.string().optional(),
  toolCalls: z.array(ModelToolCallSchema).optional(),
  name: z.string().optional(),
  /** Current-turn screenshots only — never persist these on history. */
  images: z.array(ChatImagePartSchema).max(4).optional(),
  /** Saved/restored file refs (no bytes). */
  attachments: z.array(ChatAttachmentRefSchema).max(4).optional(),
  /**
   * DeepSeek V4 thinking mode: assistant turns that issued tool_calls must
   * round-trip `reasoning_content` on every subsequent request or the API
   * returns 400. Captured from stream deltas; echoed by OpenCodeProvider.
   */
  reasoningContent: z.string().optional(),
});

export const ChatRequestSchema = z.object({
  profileId: z.string().min(1),
  messages: z.array(ChatMessageSchema).min(1),
  tools: z.array(ModelToolDefinitionSchema).default([]),
  /** Soft deadline; providers also honor AbortSignal. */
  timeoutMs: z.number().int().positive().optional(),
});

/**
 * Events yielded by a ModelProvider during streaming chat.
 * Distinct from JarvisEvent (UI/core bus): these are model-gateway only.
 */
export const ChatEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text.delta'), text: z.string() }),
  /** Thinking-mode chain-of-thought (DeepSeek `reasoning_content`); not shown in chat. */
  z.object({ type: z.literal('reasoning.delta'), text: z.string() }),
  z.object({ type: z.literal('tool_call'), call: ModelToolCallSchema }),
  z.object({
    type: z.literal('usage'),
    promptTokens: z.number().int().nonnegative().optional(),
    completionTokens: z.number().int().nonnegative().optional(),
    totalTokens: z.number().int().nonnegative().optional(),
    latencyMs: z.number().nonnegative().optional(),
  }),
  z.object({ type: z.literal('error'), code: z.string(), message: z.string() }),
  z.object({
    type: z.literal('done'),
    finishReason: z.enum(['stop', 'tool_calls', 'length', 'cancel', 'error']),
  }),
]);

export type ModelProfile = z.infer<typeof ModelProfileSchema>;
export type ModelHealth = z.infer<typeof ModelHealthSchema>;
export type ChatRole = z.infer<typeof ChatRoleSchema>;
export type ModelToolDefinition = z.infer<typeof ModelToolDefinitionSchema>;
export type ModelToolCall = z.infer<typeof ModelToolCallSchema>;
export type ChatImagePart = z.infer<typeof ChatImagePartSchema>;
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type ChatRequest = z.infer<typeof ChatRequestSchema>;
export type ChatEvent = z.infer<typeof ChatEventSchema>;
