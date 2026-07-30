import type { ModelProvider } from '@jarvis/model-gateway';
import {
  DEFAULT_PROFILES,
  getProfile,
  MockProvider,
  OllamaProvider,
} from '@jarvis/model-gateway';
import type { ModelProfile } from '@jarvis/contracts';

export interface ModelRuntime {
  provider: ModelProvider;
  profile: ModelProfile;
  profiles: readonly ModelProfile[];
}

export function createModelRuntime(options?: {
  /** Force a provider id: ollama | mock. Default: ollama, or mock when JARVIS_MODEL_PROVIDER=mock. */
  providerId?: string;
  profileId?: string;
  ollamaBaseUrl?: string;
}): ModelRuntime {
  const providerId =
    options?.providerId ??
    process.env['JARVIS_MODEL_PROVIDER'] ??
    'ollama';
  const profileId =
    options?.profileId ??
    process.env['JARVIS_MODEL_PROFILE'] ??
    (providerId === 'mock' ? 'mock' : 'jarvis-local');

  const profile = getProfile(profileId);
  const provider: ModelProvider =
    providerId === 'mock' || profile.provider === 'mock'
      ? new MockProvider()
      : new OllamaProvider({
          baseUrl: options?.ollamaBaseUrl ?? process.env['OLLAMA_HOST'] ?? 'http://127.0.0.1:11434',
        });

  return { provider, profile, profiles: DEFAULT_PROFILES };
}
