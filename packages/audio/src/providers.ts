import type { VoiceLanguage, VoiceProviderHealth } from '@jarvis/contracts';

export interface PcmFrame {
  /** Mono int16 little-endian samples. */
  samples: Int16Array;
  sampleRate: number;
  /** Monotonic ms timestamp from the capture clock when available. */
  capturedAtMs: number;
}

export interface WakeDetection {
  keyword: string;
  confidence: number;
  latencyMs: number;
}

/**
 * Keyword spotting. Must stay cheap enough to run while sleeping — Whisper
 * must not run in this path.
 */
export interface WakeWordProvider {
  readonly id: string;
  health(): Promise<VoiceProviderHealth>;
  start(): Promise<void>;
  stop(): Promise<void>;
  pushPcm(frame: PcmFrame): void;
  onDetection(cb: (ev: WakeDetection) => void): () => void;
  /** Test/dev only — never used to authorize destructive actions. */
  inject?(keyword?: string): void;
}

export type VadEvent =
  | { type: 'speech_start'; atMs: number }
  | { type: 'speech_continue'; atMs: number }
  | { type: 'speech_end'; atMs: number; pcm: Int16Array; sampleRate: number }
  | { type: 'silence'; atMs: number };

export interface VadProvider {
  readonly id: string;
  health(): Promise<VoiceProviderHealth>;
  reset(): void;
  pushPcm(frame: PcmFrame): VadEvent;
}

export interface TranscriptResult {
  text: string;
  language: VoiceLanguage;
  latencyMs: number;
}

/**
 * Speech-to-text. Called only after VAD closes an utterance — never continuously
 * while sleeping.
 */
export interface SpeechToTextProvider {
  readonly id: string;
  health(): Promise<VoiceProviderHealth>;
  transcribe(pcm: Int16Array, sampleRate: number, signal: AbortSignal): Promise<TranscriptResult>;
}
