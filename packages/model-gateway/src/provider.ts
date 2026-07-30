import type {
  ChatEvent,
  ChatRequest,
  ModelHealth,
  ModelProfile,
} from '@jarvis/contracts';

export interface ChatOptions {
  signal: AbortSignal;
}

/**
 * Provider-agnostic LLM surface. Implementations stream ChatEvents; they must
 * never execute tools — the orchestrator receives tool_call events and decides.
 */
export interface ModelProvider {
  readonly id: string;
  health(profile: ModelProfile): Promise<ModelHealth>;
  chat(request: ChatRequest, profile: ModelProfile, options: ChatOptions): AsyncIterable<ChatEvent>;
}
