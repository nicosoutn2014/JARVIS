import type { ModelProvider } from '@jarvis/model-gateway';
import {
  DEFAULT_OPENCODE_BASE_URL,
  DEFAULT_PROFILES,
  getProfile,
  MockProvider,
  OllamaProvider,
  OpenCodeProvider,
  RoutingModelProvider,
} from '@jarvis/model-gateway';
import type { ModelProfile } from '@jarvis/contracts';

export interface ModelRuntime {
  provider: ModelProvider;
  profile: ModelProfile;
  profiles: readonly ModelProfile[];
  /** True when an OpenCode API key is configured (cloud profiles usable). */
  openCodeAvailable: boolean;
  /**
   * Resolve an agent `modelProfileId`, falling back to a local profile when the
   * requested cloud provider is offline / unconfigured.
   */
  resolveProfile(profileId: string): ModelProfile;
}

/**
 * Choose the model backend from the environment.
 *
 * Always builds a {@link RoutingModelProvider} so specialists can use Ollama
 * while Jarvis (or Discovery) uses OpenCode in the same process.
 *
 *   Local (default):  nothing to set — uses Ollama + the `jarvis-local` profile.
 *   Cloud (paid/free): JARVIS_MODEL_PROFILE=opencode-kimi | opencode-grok |
 *                      opencode-deepseek | opencode-deepseek-free
 *                      plus OPENCODE_API_KEY.
 *                      Optional: OPENCODE_BASE_URL, OPENCODE_MODEL.
 *                      For Jarvis/Coding chat, JARVIS_MODEL_PROFILE also remaps
 *                      those agents (see harness registry).
 */
export function createModelRuntime(options?: {
  /** Force a provider id: ollama | mock | opencode. Default from JARVIS_MODEL_PROVIDER, else ollama. */
  providerId?: string;
  profileId?: string;
  ollamaBaseUrl?: string;
}): ModelRuntime {
  const providerEnv = options?.providerId ?? process.env['JARVIS_MODEL_PROVIDER'];
  const defaultProfile =
    providerEnv === 'mock'
      ? 'mock'
      : providerEnv === 'opencode'
        ? 'opencode-kimi'
        : 'jarvis-local';
  const profileId = options?.profileId ?? process.env['JARVIS_MODEL_PROFILE'] ?? defaultProfile;

  let profile = getProfile(profileId);

  // Gateway model ids drift. OPENCODE_MODEL only pins the *default* chat profile
  // (Jarvis), never specialist profiles — so Zen free DeepSeek stays free.
  const modelOverride = process.env['OPENCODE_MODEL']?.trim() ?? '';
  if (profile.provider === 'opencode' && modelOverride !== '' && profile.id === profileId) {
    profile = { ...profile, model: modelOverride };
  }

  const useMock = providerEnv === 'mock' || profile.provider === 'mock';
  const apiKey = process.env['OPENCODE_API_KEY']?.trim() ?? '';
  const openCodeAvailable = apiKey !== '';

  const providers = new Map<string, ModelProvider>();
  if (useMock) {
    const mock = new MockProvider();
    providers.set('mock', mock);
    providers.set('ollama', mock);
    providers.set('opencode', mock);
  } else {
    providers.set(
      'ollama',
      new OllamaProvider({
        baseUrl: options?.ollamaBaseUrl ?? process.env['OLLAMA_HOST'] ?? 'http://127.0.0.1:11434',
      }),
    );
    if (openCodeAvailable) {
      providers.set(
        'opencode',
        new OpenCodeProvider({
          apiKey,
          baseUrl: process.env['OPENCODE_BASE_URL'] ?? DEFAULT_OPENCODE_BASE_URL,
        }),
      );
    }
  }

  const provider = new RoutingModelProvider(providers);

  const resolveProfile = (id: string): ModelProfile => {
    let resolved = getProfile(id);
    // Do not apply OPENCODE_MODEL to specialists (would force Kimi onto Zen free).
    if (resolved.provider === 'opencode' && modelOverride !== '' && id === profileId) {
      resolved = { ...resolved, model: modelOverride };
    }
    if (useMock) {
      return getProfile('mock');
    }
    if (resolved.provider === 'opencode' && !openCodeAvailable) {
      // Prefer the small local router when cloud is offline; fall back to coder.
      try {
        return getProfile('jarvis-fast');
      } catch {
        return getProfile('jarvis-local');
      }
    }
    if (!providers.has(resolved.provider)) {
      return getProfile('jarvis-local');
    }
    return resolved;
  };

  // If the process default profile needs OpenCode but there is no key, fall back.
  if (profile.provider === 'opencode' && !openCodeAvailable && !useMock) {
    profile = resolveProfile(profile.id);
  }

  return {
    provider,
    profile,
    profiles: DEFAULT_PROFILES,
    openCodeAvailable: useMock || openCodeAvailable,
    resolveProfile,
  };
}
