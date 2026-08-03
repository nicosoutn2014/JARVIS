import type { TtsProviderId } from '@jarvis/contracts';
import { inferLanguage } from '../agents/style.js';

/** Default English blend (matches TtsConfig / ADR 0006). */
export const KOKORO_VOICE_EN = 'bm_fable(1)+bm_lewis(1)';

/**
 * Spanish Kokoro voice. English-only blends (bm_*) mangle Spanish;
 * `em_alex` is an es-MX male voice available on kokoro-fastapi.
 */
export const KOKORO_VOICE_ES = 'em_alex';

/**
 * Pick the Kokoro voice for one utterance.
 * Explicit request overrides win; otherwise Spanish text → em_alex.
 */
export function resolveKokoroSpeakVoice(options: {
  text: string;
  provider: TtsProviderId;
  configuredVoice: string;
  /** Per-request override from TtsSpeakRequest.voice */
  overrideVoice?: string;
}): string {
  if (options.overrideVoice !== undefined) return options.overrideVoice;
  if (options.provider !== 'kokoro') return options.configuredVoice;
  if (inferLanguage(options.text) === 'es') return KOKORO_VOICE_ES;
  return options.configuredVoice;
}
