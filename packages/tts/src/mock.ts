import type { TtsHealth, TtsProfile } from '@jarvis/contracts';
import type { AudioChunk, SpeakOptions, TTSProvider } from './provider.js';

/**
 * Deterministic provider for unit/CI tests. Yields a short silent PCM buffer
 * (24 kHz mono int16) and never contacts the network.
 */
export class MockTtsProvider implements TTSProvider {
  readonly id = 'mock';
  lastSpoken: string | undefined;
  speakCalls = 0;

  health(profile: TtsProfile): Promise<TtsHealth> {
    return Promise.resolve({
      ok: true,
      provider: 'mock',
      voice: profile.voice,
      latencyMs: 0,
      checkedAt: new Date().toISOString(),
    });
  }

  voices(): Promise<string[]> {
    return Promise.resolve(['mock']);
  }

  async *speak(
    text: string,
    _profile: TtsProfile,
    options: SpeakOptions,
  ): AsyncIterable<AudioChunk> {
    await Promise.resolve();
    if (options.signal.aborted) return;
    this.speakCalls += 1;
    this.lastSpoken = text;
    // 20 ms of silence at 24 kHz mono int16.
    const samples = Math.floor(24_000 * 0.02);
    const bytes = new Uint8Array(samples * 2);
    yield { bytes, seq: 0 };
  }
}
