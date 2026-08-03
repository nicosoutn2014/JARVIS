import type { TtsProviderId } from '@jarvis/contracts';
import { FishAudioProvider, type FishAudioProviderOptions } from './fish.js';
import { KokoroProvider, type KokoroProviderOptions } from './kokoro.js';
import { MockTtsProvider } from './mock.js';
import type { TTSProvider } from './provider.js';
import { SystemTtsProvider } from './system.js';

export interface CreateTtsProviderOptions {
  /** Preferred provider id from saved config. */
  id?: TtsProviderId;
  /** Force mock (tests / CI). */
  forceMock?: boolean;
  /** Passed to Fish / Kokoro constructors (tests). */
  fetch?: typeof fetch;
  fish?: FishAudioProviderOptions;
  kokoro?: KokoroProviderOptions;
}

/**
 * Resolve the TTS implementation from env + config.
 *
 * Order: forceMock / `JARVIS_TTS=mock` → system → fish → kokoro (default).
 */
export function createTtsProvider(options: CreateTtsProviderOptions = {}): TTSProvider {
  const env = process.env['JARVIS_TTS']?.trim().toLowerCase();
  if (options.forceMock === true || options.id === 'mock' || env === 'mock') {
    return new MockTtsProvider();
  }
  if (options.id === 'system' || env === 'system') {
    return new SystemTtsProvider();
  }
  if (options.id === 'fish' || env === 'fish') {
    return new FishAudioProvider({
      ...options.fish,
      ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
    });
  }
  return new KokoroProvider({
    ...options.kokoro,
    ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
  });
}

/** Effective provider id after env overrides (does not instantiate). */
export function resolveTtsProviderId(
  configId: TtsProviderId,
  options: { forceMock?: boolean } = {},
): TtsProviderId {
  const env = process.env['JARVIS_TTS']?.trim().toLowerCase();
  if (options.forceMock === true || env === 'mock') return 'mock';
  if (env === 'system') return 'system';
  if (env === 'fish') return 'fish';
  if (env === 'kokoro') return 'kokoro';
  return configId;
}
