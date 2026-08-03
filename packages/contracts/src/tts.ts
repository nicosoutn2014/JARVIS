import { z } from 'zod';

/**
 * Text-to-speech providers. `kokoro` is a local HTTP service (the default),
 * `system` is the macOS voice used as a fallback, `mock` is for tests.
 * `fish` is an **explicit opt-in** cloud exception (Fish Audio); default stays
 * local — see ADR 0006.
 */
export const TtsProviderIdSchema = z.enum(['kokoro', 'fish', 'system', 'mock']);

/** Raw 16-bit PCM is what the audio pipeline wants; wav is useful for debugging. */
export const TtsAudioFormatSchema = z.enum(['pcm', 'wav', 'mp3']);

export const TtsProfileSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  provider: TtsProviderIdSchema,
  /**
   * Base URL of the TTS service. Kokoro must stay loopback (ADR 0006);
   * Fish uses `https://api.fish.audio` when opted in via `JARVIS_TTS=fish`.
   */
  baseUrl: z.string().min(1).default('http://127.0.0.1:8880'),
  endpoint: z.string().startsWith('/').default('/v1/audio/speech'),
  model: z.string().min(1).default('kokoro'),
  /**
   * Voice id, or a weighted combination using Kokoro's syntax,
   * e.g. `bm_fable(1)+bm_lewis(1)`.
   */
  voice: z.string().min(1).default('bm_fable(1)+bm_lewis(1)'),
  speed: z.number().min(0.25).max(4).default(1.3),
  responseFormat: TtsAudioFormatSchema.default('pcm'),
  sampleRate: z.number().int().positive().default(24_000),
  channels: z.union([z.literal(1), z.literal(2)]).default(1),
  /** Only int16 is produced today; declared so the player never has to guess. */
  sampleFormat: z.literal('int16').default('int16'),
  streaming: z.boolean().default(true),
  timeoutMs: z.number().int().positive().default(60_000),
});

export const TtsHealthSchema = z.object({
  ok: z.boolean(),
  provider: TtsProviderIdSchema,
  voice: z.string().optional(),
  latencyMs: z.number().nonnegative().optional(),
  error: z.string().optional(),
  checkedAt: z.iso.datetime(),
});

export const TtsSpeakRequestSchema = z.object({
  /** The final text Jarvis should say. Never prompts, tool output, or reasoning. */
  text: z.string().min(1).max(5_000),
  /** Overrides the profile voice for this utterance only. */
  voice: z.string().min(1).optional(),
  speed: z.number().min(0.25).max(4).optional(),
});

/** Persisted user preferences for the local TTS path (Fase 7). */
export const TtsConfigSchema = z.object({
  provider: TtsProviderIdSchema.default('kokoro'),
  voice: z.string().min(1).default('bm_fable(1)+bm_lewis(1)'),
  speed: z.number().min(0.25).max(4).default(1.3),
  baseUrl: z.string().min(1).default('http://127.0.0.1:8880'),
  updatedAt: z.iso.datetime().optional(),
});

/** Local usage / error telemetry — never includes spoken text or secrets. */
export const TtsTelemetryEntrySchema = z.object({
  at: z.iso.datetime(),
  ok: z.boolean(),
  provider: TtsProviderIdSchema,
  voice: z.string().min(1),
  latencyMs: z.number().nonnegative(),
  sentences: z.number().int().nonnegative(),
  redacted: z.boolean(),
  error: z.string().optional(),
});

export type TtsProviderId = z.infer<typeof TtsProviderIdSchema>;
export type TtsAudioFormat = z.infer<typeof TtsAudioFormatSchema>;
export type TtsProfile = z.infer<typeof TtsProfileSchema>;
export type TtsHealth = z.infer<typeof TtsHealthSchema>;
export type TtsSpeakRequest = z.infer<typeof TtsSpeakRequestSchema>;
export type TtsConfig = z.infer<typeof TtsConfigSchema>;
export type TtsTelemetryEntry = z.infer<typeof TtsTelemetryEntrySchema>;
