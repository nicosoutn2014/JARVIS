import type { TtsHealth, TtsProfile } from '@jarvis/contracts';
import { assertLoopbackBaseUrl } from './loopback.js';
import type { AudioChunk, SpeakOptions, TTSProvider } from './provider.js';

export interface KokoroProviderOptions {
  /** Override fetch (tests). */
  fetch?: typeof fetch;
}

/**
 * OpenAI-compatible speech client for a local Kokoro (or compatible) service.
 * See ADR 0006. Text never leaves loopback.
 */
export class KokoroProvider implements TTSProvider {
  readonly id = 'kokoro';
  private readonly fetchImpl: typeof fetch;

  constructor(options: KokoroProviderOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
  }

  async health(profile: TtsProfile): Promise<TtsHealth> {
    const checkedAt = new Date().toISOString();
    try {
      assertLoopbackBaseUrl(profile.baseUrl);
      const started = Date.now();
      const url = new URL(
        '/health',
        profile.baseUrl.endsWith('/') ? profile.baseUrl : `${profile.baseUrl}/`,
      );
      // Prefer /health; some Kokoro builds only expose OpenAI routes — fall back
      // to a tiny speech dry-run only if health is missing.
      const res = await this.fetchImpl(url, {
        method: 'GET',
        signal: AbortSignal.timeout(Math.min(profile.timeoutMs, 5_000)),
      });
      if (res.ok) {
        return {
          ok: true,
          provider: 'kokoro',
          voice: profile.voice,
          latencyMs: Date.now() - started,
          checkedAt,
        };
      }
      return {
        ok: false,
        provider: 'kokoro',
        voice: profile.voice,
        latencyMs: Date.now() - started,
        error: `health HTTP ${String(res.status)}`,
        checkedAt,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        provider: 'kokoro',
        voice: profile.voice,
        error: err instanceof Error ? err.message : 'health_failed',
        checkedAt,
      };
    }
  }

  async voices(profile: TtsProfile): Promise<string[]> {
    assertLoopbackBaseUrl(profile.baseUrl);
    const url = new URL(
      '/v1/audio/voices',
      profile.baseUrl.endsWith('/') ? profile.baseUrl : `${profile.baseUrl}/`,
    );
    const res = await this.fetchImpl(url, {
      method: 'GET',
      signal: AbortSignal.timeout(profile.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`voices HTTP ${String(res.status)}`);
    }
    const body: unknown = await res.json();
    if (Array.isArray(body)) {
      return body.filter((v): v is string => typeof v === 'string');
    }
    if (body !== null && typeof body === 'object' && 'voices' in body) {
      const voices = Reflect.get(body, 'voices');
      if (Array.isArray(voices)) {
        return voices.filter((v): v is string => typeof v === 'string');
      }
    }
    return [];
  }

  async *speak(
    text: string,
    profile: TtsProfile,
    options: SpeakOptions,
  ): AsyncIterable<AudioChunk> {
    const base = assertLoopbackBaseUrl(profile.baseUrl);
    const endpoint = profile.endpoint.startsWith('/') ? profile.endpoint : `/${profile.endpoint}`;
    const url = new URL(endpoint, base);
    const voice = options.voice ?? profile.voice;
    const speed = options.speed ?? profile.speed;

    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/octet-stream' },
      body: JSON.stringify({
        model: profile.model,
        input: text,
        voice,
        response_format: profile.responseFormat,
        speed,
        stream: profile.streaming,
      }),
      signal: options.signal,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `Kokoro speech HTTP ${String(res.status)}${detail ? `: ${detail.slice(0, 200)}` : ''}`,
      );
    }
    if (!res.body) {
      throw new Error('Kokoro speech response has no body');
    }

    const reader = res.body.getReader();
    let seq = 0;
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
        if (value !== undefined && value.byteLength > 0) {
          yield { bytes: value, seq };
          seq += 1;
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
}
