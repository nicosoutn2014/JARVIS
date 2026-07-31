import type { VoiceProviderHealth } from '@jarvis/contracts';
import type { PcmFrame, VadEvent, VadProvider } from './providers.js';

export interface EnergyVadOptions {
  /** RMS threshold above which a frame counts as speech (int16 scale). */
  speechThreshold?: number;
  /** Consecutive speech frames to open an utterance. */
  startFrames?: number;
  /** Consecutive silence frames to close an utterance. */
  endFrames?: number;
  /** Max utterance length in samples (default ~12s at 16 kHz). */
  maxSamples?: number;
}

/**
 * Lightweight local VAD — no model download. Good enough to segment utterances
 * for Whisper; swap for Silero/sherpa via VadProvider when models are present.
 */
export class EnergyVadProvider implements VadProvider {
  readonly id = 'energy-vad';
  private readonly speechThreshold: number;
  private readonly startFrames: number;
  private readonly endFrames: number;
  private readonly maxSamples: number;
  private speaking = false;
  private speechCount = 0;
  private silenceCount = 0;
  private buffer: number[] = [];
  private sampleRate = 16_000;

  constructor(options: EnergyVadOptions = {}) {
    this.speechThreshold = options.speechThreshold ?? 500;
    this.startFrames = options.startFrames ?? 3;
    this.endFrames = options.endFrames ?? 8;
    this.maxSamples = options.maxSamples ?? 16_000 * 12;
  }

  health(): Promise<VoiceProviderHealth> {
    return Promise.resolve({
      ok: true,
      provider: this.id,
      detail: `threshold=${String(this.speechThreshold)}`,
    });
  }

  reset(): void {
    this.speaking = false;
    this.speechCount = 0;
    this.silenceCount = 0;
    this.buffer = [];
  }

  pushPcm(frame: PcmFrame): VadEvent {
    this.sampleRate = frame.sampleRate;
    const rms = rootMeanSquare(frame.samples);
    const isSpeech = rms >= this.speechThreshold;

    if (!this.speaking) {
      if (isSpeech) {
        this.speechCount += 1;
        this.append(frame.samples);
        if (this.speechCount >= this.startFrames) {
          this.speaking = true;
          this.silenceCount = 0;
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
      return { type: 'speech_continue', atMs: frame.capturedAtMs };
    }

    this.silenceCount += 1;
    if (this.silenceCount >= this.endFrames || this.buffer.length >= this.maxSamples) {
      const pcm = Int16Array.from(this.buffer);
      this.reset();
      return { type: 'speech_end', atMs: frame.capturedAtMs, pcm, sampleRate: this.sampleRate };
    }
    return { type: 'speech_continue', atMs: frame.capturedAtMs };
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
