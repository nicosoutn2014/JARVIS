import { z } from 'zod';

/**
 * Hands-free voice pipeline states (Fase 6). The UI must reflect these
 * exactly — never invent listening/thinking animations the core did not report.
 */
export const VoiceStateSchema = z.enum([
  'sleeping',
  'awakening',
  'listening',
  'transcribing',
  'thinking',
  'speaking',
  'follow_up_window',
  'error',
]);

export const VoiceLanguageSchema = z.enum(['en', 'es', 'unknown']);

export const VoiceProviderHealthSchema = z.object({
  ok: z.boolean(),
  provider: z.string().min(1),
  detail: z.string().optional(),
  latencyMs: z.number().nonnegative().optional(),
});

export const VoiceTimingSchema = z.object({
  wakeMs: z.number().nonnegative().optional(),
  vadMs: z.number().nonnegative().optional(),
  sttMs: z.number().nonnegative().optional(),
  thinkMs: z.number().nonnegative().optional(),
  speakMs: z.number().nonnegative().optional(),
  totalMs: z.number().nonnegative().optional(),
});

export const VoiceUtteranceSchema = z.object({
  text: z.string().min(1),
  language: VoiceLanguageSchema,
  /** True when this turn did not need the wake phrase (follow-up window). */
  followUp: z.boolean(),
  timings: VoiceTimingSchema,
});

export const VoiceStatusSchema = z.object({
  state: VoiceStateSchema,
  enabled: z.boolean(),
  micStreaming: z.boolean(),
  followUpUntil: z.iso.datetime().optional(),
  lastError: z.string().optional(),
  lastUtterance: VoiceUtteranceSchema.optional(),
  wake: VoiceProviderHealthSchema,
  vad: VoiceProviderHealthSchema,
  stt: VoiceProviderHealthSchema,
  tts: VoiceProviderHealthSchema.optional(),
  sampleRate: z.number().int().positive().default(16_000),
  /** Never persist raw PCM by default — this flag is always false unless debug. */
  persistRawAudio: z.literal(false).default(false),
});

export type VoiceState = z.infer<typeof VoiceStateSchema>;
export type VoiceLanguage = z.infer<typeof VoiceLanguageSchema>;
export type VoiceProviderHealth = z.infer<typeof VoiceProviderHealthSchema>;
export type VoiceTiming = z.infer<typeof VoiceTimingSchema>;
export type VoiceUtterance = z.infer<typeof VoiceUtteranceSchema>;
export type VoiceStatus = z.infer<typeof VoiceStatusSchema>;
