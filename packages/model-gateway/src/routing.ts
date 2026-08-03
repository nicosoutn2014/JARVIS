import type { ChatEvent, ChatRequest, ModelHealth, ModelProfile } from '@jarvis/contracts';
import type { ChatOptions, ModelProvider } from './provider.js';

/**
 * Dispatches chat/health to the concrete provider matching `profile.provider`.
 * Lets one process mix Ollama (local) and OpenCode (cloud) per agent profile.
 */
export class RoutingModelProvider implements ModelProvider {
  readonly id = 'routing';

  constructor(private readonly providers: ReadonlyMap<string, ModelProvider>) {}

  private resolve(profile: ModelProfile): ModelProvider {
    const provider = this.providers.get(profile.provider);
    if (!provider) {
      throw new Error(`No model provider registered for "${profile.provider}"`);
    }
    return provider;
  }

  health(profile: ModelProfile): Promise<ModelHealth> {
    return this.resolve(profile).health(profile);
  }

  async *chat(
    request: ChatRequest,
    profile: ModelProfile,
    options: ChatOptions,
  ): AsyncIterable<ChatEvent> {
    yield* this.resolve(profile).chat(request, profile, options);
  }
}
