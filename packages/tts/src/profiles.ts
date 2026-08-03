import { TtsProfileSchema, type TtsProfile } from '@jarvis/contracts';

/** Default profiles — call sites select by id, never by raw voice string. */
export const DEFAULT_TTS_PROFILES: readonly TtsProfile[] = [
  TtsProfileSchema.parse({
    id: 'jarvis-kokoro',
    displayName: 'Jarvis (Kokoro local)',
    provider: 'kokoro',
    baseUrl: 'http://127.0.0.1:8880',
    endpoint: '/v1/audio/speech',
    model: 'kokoro',
    voice: 'bm_fable(1)+bm_lewis(1)',
    speed: 1.3,
    responseFormat: 'pcm',
    sampleRate: 24_000,
    channels: 1,
    sampleFormat: 'int16',
    streaming: true,
    timeoutMs: 60_000,
  }),
  TtsProfileSchema.parse({
    id: 'jarvis-fish',
    displayName: 'Jarvis (Fish Audio)',
    provider: 'fish',
    baseUrl: 'https://api.fish.audio',
    endpoint: '/v1/tts',
    model: 's2.1-pro-free',
    /** Overridden by `JARVIS_FISH_REFERENCE_ID` at runtime. */
    voice: 'unset-reference-id',
    speed: 1,
    responseFormat: 'pcm',
    sampleRate: 24_000,
    channels: 1,
    sampleFormat: 'int16',
    streaming: true,
    timeoutMs: 60_000,
  }),
  TtsProfileSchema.parse({
    id: 'system',
    displayName: 'System voice (fallback)',
    provider: 'system',
    baseUrl: 'http://127.0.0.1:9',
    endpoint: '/unused',
    model: 'system',
    voice: 'Samantha',
    speed: 1,
    responseFormat: 'wav',
    sampleRate: 22_050,
    channels: 1,
    sampleFormat: 'int16',
    streaming: false,
    timeoutMs: 30_000,
  }),
  TtsProfileSchema.parse({
    id: 'mock',
    displayName: 'Mock (tests)',
    provider: 'mock',
    baseUrl: 'http://127.0.0.1:9',
    endpoint: '/unused',
    model: 'mock',
    voice: 'mock',
    speed: 1,
    responseFormat: 'pcm',
    sampleRate: 24_000,
    channels: 1,
    sampleFormat: 'int16',
    streaming: true,
    timeoutMs: 5_000,
  }),
];

export function getTtsProfile(
  id: string,
  profiles: readonly TtsProfile[] = DEFAULT_TTS_PROFILES,
): TtsProfile {
  const found = profiles.find((p) => p.id === id);
  if (!found) {
    throw new Error(`Unknown TTS profile: ${id}`);
  }
  return found;
}
