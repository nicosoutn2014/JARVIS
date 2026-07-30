import type { TtsProfile } from '@jarvis/contracts';
import type { AudioChunk, SpeakOptions, TTSProvider } from './provider.js';
import { redactForSpeech } from './redact.js';

export interface SpeakResult {
  redacted: boolean;
  rules: string[];
  chunks: AsyncIterable<AudioChunk>;
}

/**
 * Single entry for synthesis: redact secrets, then stream audio from the
 * provider. Callers must never bypass this for user-facing speech.
 */
export function speakRedacted(
  provider: TTSProvider,
  text: string,
  profile: TtsProfile,
  options: SpeakOptions,
): SpeakResult {
  const { text: safe, count, rules } = redactForSpeech(text);
  return {
    redacted: count > 0,
    rules,
    chunks: provider.speak(safe, profile, options),
  };
}
