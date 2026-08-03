import type { TtsHealth, TtsProfile } from '@jarvis/contracts';
import type { AudioChunk, SpeakOptions, TTSProvider } from './provider.js';

const DEFAULT_BASE_URL = 'https://api.fish.audio';
const DEFAULT_MODEL = 's2.1-pro-free';

export interface FishAudioProviderOptions {
  /** Override fetch (tests). */
  fetch?: typeof fetch;
  /** Bearer token; defaults to `FISH_API_KEY`. */
  apiKey?: string;
  /** Fish TTS model header; defaults to `JARVIS_FISH_MODEL` or s2.1-pro-free. */
  model?: string;
}

/**
 * Fish Audio HTTP TTS (opt-in cloud). Streams PCM int16 in memory — never
 * writes audio files. See ADR 0006 for the local-default / Fish exception.
 */
export class FishAudioProvider implements TTSProvider {
  readonly id = 'fish';
  private readonly fetchImpl: typeof fetch;
  private readonly apiKey: string | undefined;
  private readonly modelOverride: string | undefined;

  constructor(options: FishAudioProviderOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.apiKey = options.apiKey ?? process.env['FISH_API_KEY'];
    this.modelOverride = options.model ?? process.env['JARVIS_FISH_MODEL'];
  }

  async health(profile: TtsProfile): Promise<TtsHealth> {
    const checkedAt = new Date().toISOString();
    const missing = this.missingConfig(profile);
    if (missing !== undefined) {
      return {
        ok: false,
        provider: 'fish',
        voice: profile.voice,
        error: missing,
        checkedAt,
      };
    }
    return {
      ok: true,
      provider: 'fish',
      voice: profile.voice,
      latencyMs: 0,
      checkedAt,
    };
  }

  voices(profile: TtsProfile): Promise<string[]> {
    return Promise.resolve(profile.voice ? [profile.voice] : []);
  }

  async *speak(
    text: string,
    profile: TtsProfile,
    options: SpeakOptions,
  ): AsyncIterable<AudioChunk> {
    const missing = this.missingConfig(profile);
    if (missing !== undefined) {
      throw new Error(missing);
    }

    const base = (profile.baseUrl || DEFAULT_BASE_URL).replace(/\/$/, '');
    const endpoint = profile.endpoint.startsWith('/') ? profile.endpoint : `/${profile.endpoint}`;
    const url = `${base}${endpoint}`;
    const referenceId = options.voice ?? profile.voice;
    const speed = clampFishSpeed(options.speed ?? profile.speed);
    const model = this.modelOverride ?? profile.model ?? DEFAULT_MODEL;
    const sampleRate = profile.sampleRate > 0 ? profile.sampleRate : 24_000;

    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.apiKey!}`,
        'content-type': 'application/json',
        accept: 'application/octet-stream',
        model,
      },
      body: JSON.stringify({
        text,
        reference_id: referenceId,
        format: 'pcm',
        sample_rate: sampleRate,
        latency: 'balanced',
        prosody: { speed },
      }),
      signal: options.signal,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const safe = detail.slice(0, 200).replace(this.apiKey ?? '', '[redacted]');
      throw new Error(
        `Fish speech HTTP ${String(res.status)}${safe ? `: ${safe}` : ''}`,
      );
    }
    if (!res.body) {
      throw new Error('Fish speech response has no body');
    }

    const reader = res.body.getReader();
    let seq = 0;
    let pending = new Uint8Array(0);
    try {
      for (;;) {
        if (options.signal.aborted) {
          await reader.cancel().catch(() => undefined);
          return;
        }
        const readResult = (await reader.read()) as {
          done: boolean;
          value?: Uint8Array;
        };
        if (readResult.done) break;
        const value = readResult.value;
        if (value === undefined || value.byteLength === 0) continue;

        // Keep int16 frames aligned across chunk boundaries.
        const merged = new Uint8Array(pending.byteLength + value.byteLength);
        merged.set(pending, 0);
        merged.set(value, pending.byteLength);
        const even = merged.byteLength - (merged.byteLength % 2);
        if (even > 0) {
          yield { bytes: merged.subarray(0, even), seq };
          seq += 1;
        }
        pending = even < merged.byteLength ? merged.subarray(even) : new Uint8Array(0);
      }
      if (pending.byteLength >= 2) {
        const even = pending.byteLength - (pending.byteLength % 2);
        yield { bytes: pending.subarray(0, even), seq };
      }
    } finally {
      reader.releaseLock();
    }
  }

  private missingConfig(profile: TtsProfile): string | undefined {
    if (this.apiKey === undefined || this.apiKey.trim() === '') {
      return 'FISH_API_KEY is required when JARVIS_TTS=fish';
    }
    const ref = profile.voice?.trim() ?? '';
    if (ref === '') {
      return 'JARVIS_FISH_REFERENCE_ID (voice) is required when JARVIS_TTS=fish';
    }
    return undefined;
  }
}

function clampFishSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1;
  return Math.min(2, Math.max(0.5, speed));
}
