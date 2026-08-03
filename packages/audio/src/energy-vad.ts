import type { VoiceProviderHealth } from '@jarvis/contracts';
import type { PcmFrame, VadEvent, VadProvider } from './providers.js';

export interface EnergyVadOptions {
  /** RMS threshold above which a frame counts as speech (int16 scale). */
  speechThreshold?: number;
  /** Consecutive speech frames to open an utterance. */
  startFrames?: number;
  /**
   * Silence duration before closing an utterance (ms).
   * Default 2500 — mid-sentence think pause without feeling sluggish.
   * Ignored when `endFrames` is set (tests / legacy).
   */
  endSilenceMs?: number;
  /** Consecutive silence frames to close (overrides endSilenceMs when set). */
  endFrames?: number;
  /** Max utterance length in samples (default ~12s at 16 kHz). */
  maxSamples?: number;
}

/** Default end-of-speech hangover for conversational dictation. */
export const DEFAULT_END_SILENCE_MS = 2500;

/** Default speech RMS (int16). Pre-sensitivity-tweak value (was briefly 250). */
export const DEFAULT_SPEECH_THRESHOLD = 500;

/** Consecutive speech frames to open an utterance. */
export const DEFAULT_START_FRAMES = 3;

/**
 * Lightweight local VAD — no model download. Good enough to segment utterances
 * for Whisper; swap for Silero/sherpa via VadProvider when models are present.
 */
export class EnergyVadProvider implements VadProvider {
  readonly id = 'energy-vad';
  private readonly speechThreshold: number;
  private readonly startFrames: number;
  private readonly endFrames: number | undefined;
  private readonly endSilenceMs: number | undefined;
  private readonly maxSamples: number;
  private speaking = false;
  private speechCount = 0;
  private silenceCount = 0;
  private silenceMs = 0;
  private buffer: number[] = [];
  private sampleRate = 16_000;

  constructor(options: EnergyVadOptions = {}) {
    this.speechThreshold = options.speechThreshold ?? DEFAULT_SPEECH_THRESHOLD;
    this.startFrames = options.startFrames ?? DEFAULT_START_FRAMES;
    this.endFrames = options.endFrames;
    this.endSilenceMs =
      options.endFrames !== undefined
        ? options.endSilenceMs
        : (options.endSilenceMs ?? DEFAULT_END_SILENCE_MS);
    this.maxSamples = options.maxSamples ?? 16_000 * 12;
  }

  health(): Promise<VoiceProviderHealth> {
    const end =
      this.endFrames !== undefined
        ? `endFrames=${String(this.endFrames)}`
        : `endSilenceMs=${String(this.endSilenceMs ?? DEFAULT_END_SILENCE_MS)}`;
    return Promise.resolve({
      ok: true,
      provider: this.id,
      detail: `threshold=${String(this.speechThreshold)};${end}`,
    });
  }

  reset(): void {
    this.speaking = false;
    this.speechCount = 0;
    this.silenceCount = 0;
    this.silenceMs = 0;
    this.buffer = [];
  }

  pushPcm(frame: PcmFrame): VadEvent {
    this.sampleRate = frame.sampleRate;
    const rms = rootMeanSquare(frame.samples);
    const isSpeech = rms >= this.speechThreshold;
    const frameMs =
      frame.sampleRate > 0 ? (frame.samples.length / frame.sampleRate) * 1000 : 0;

    if (!this.speaking) {
      if (isSpeech) {
        this.speechCount += 1;
        this.append(frame.samples);
        if (this.speechCount >= this.startFrames) {
          this.speaking = true;
          this.silenceCount = 0;
          this.silenceMs = 0;
          return { type: 'speech_start', atMs: frame.capturedAtMs };
        }
      } else {
        this.speechCount = 0;
        this.buffer = [];
      }
      return { type: 'silence', atMs: frame.capturedAtMs };
    }

    this.append(frame.samples);
    if (isSpeech) {
      this.silenceCount = 0;
      this.silenceMs = 0;
      return { type: 'speech_continue', atMs: frame.capturedAtMs };
    }

    this.silenceCount += 1;
    this.silenceMs += frameMs;
    if (this.shouldEndUtterance() || this.buffer.length >= this.maxSamples) {
      const pcm = Int16Array.from(this.buffer);
      this.reset();
      return { type: 'speech_end', atMs: frame.capturedAtMs, pcm, sampleRate: this.sampleRate };
    }
    return { type: 'speech_continue', atMs: frame.capturedAtMs };
  }

  private shouldEndUtterance(): boolean {
    if (this.endFrames !== undefined && this.silenceCount >= this.endFrames) {
      return true;
    }
    if (this.endSilenceMs !== undefined && this.silenceMs >= this.endSilenceMs) {
      return true;
    }
    return false;
  }

  private append(samples: Int16Array): void {
    for (const s of samples) {
      if (this.buffer.length >= this.maxSamples) break;
      this.buffer.push(s);
    }
  }
}

function rootMeanSquare(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / samples.length);
}
