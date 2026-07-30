import type { TtsHealth, TtsProfile } from '@jarvis/contracts';

export interface SpeakOptions {
  signal: AbortSignal;
  /** Overrides the profile voice for this utterance only. */
  voice?: string;
  speed?: number;
}

/**
 * Raw audio as produced by the provider, in the profile's declared format.
 * Chunks arrive as they are synthesized so playback can start immediately.
 */
export interface AudioChunk {
  bytes: Uint8Array;
  /** Index in the stream, starting at 0. */
  seq: number;
}

/**
 * Provider-agnostic speech synthesis. Implementations receive only the final
 * text Jarvis will say — never prompts, tool output, memory, or reasoning.
 */
export interface TTSProvider {
  readonly id: string;
  health(profile: TtsProfile): Promise<TtsHealth>;
  /** List selectable voice ids, when the provider can report them. */
  voices?(profile: TtsProfile): Promise<string[]>;
  speak(text: string, profile: TtsProfile, options: SpeakOptions): AsyncIterable<AudioChunk>;
}
