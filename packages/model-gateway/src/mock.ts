import type {
  ChatEvent,
  ChatRequest,
  ModelHealth,
  ModelProfile,
  ModelToolCall,
} from '@jarvis/contracts';
import type { ChatOptions, ModelProvider } from './provider.js';

export interface MockProviderScript {
  /** Events to yield for the next chat() call (excluding automatic done). */
  events: ChatEvent[];
}

/**
 * Deterministic provider for unit/CI tests. Does not contact the network.
 * Queue scripts with `enqueue`, or rely on the default list_files tool_call.
 */
export class MockProvider implements ModelProvider {
  readonly id = 'mock';
  private readonly queue: MockProviderScript[] = [];

  enqueue(script: MockProviderScript): void {
    this.queue.push(script);
  }

  health(profile: ModelProfile): Promise<ModelHealth> {
    return Promise.resolve({
      ok: true,
      provider: this.id,
      model: profile.model,
      latencyMs: 0,
      checkedAt: new Date().toISOString(),
    });
  }

  async *chat(
    request: ChatRequest,
    _profile: ModelProfile,
    options: ChatOptions,
  ): AsyncIterable<ChatEvent> {
    await Promise.resolve();
    if (options.signal.aborted) {
      yield { type: 'error', code: 'cancelled', message: 'Aborted' };
      yield { type: 'done', finishReason: 'cancel' };
      return;
    }

    const script = this.queue.shift();
    if (script) {
      for (const event of script.events) {
        if (options.signal.aborted) {
          yield { type: 'done', finishReason: 'cancel' };
          return;
        }
        yield event;
      }
      const hasDone = script.events.some((e) => e.type === 'done');
      if (!hasDone) {
        const hasTools = script.events.some((e) => e.type === 'tool_call');
        yield {
          type: 'done',
          finishReason: hasTools ? 'tool_calls' : 'stop',
        };
      }
      return;
    }

    // Default: if last message is a tool result, answer in Spanish/English briefly.
    const last = request.messages[request.messages.length - 1];
    if (last?.role === 'tool') {
      yield {
        type: 'text.delta',
        text: 'Based on the project files I consulted, this looks like a software workspace. (mock)',
      };
      yield {
        type: 'usage',
        promptTokens: 10,
        completionTokens: 20,
        totalTokens: 30,
        latencyMs: 1,
      };
      yield { type: 'done', finishReason: 'stop' };
      return;
    }

    const call: ModelToolCall = {
      id: 'mock-list-1',
      name: 'list_files',
      arguments: { path: '.', maxDepth: 2 },
    };
    yield { type: 'text.delta', text: 'Let me inspect the project structure. ' };
    yield { type: 'tool_call', call };
    yield { type: 'usage', promptTokens: 5, completionTokens: 8, totalTokens: 13, latencyMs: 1 };
    yield { type: 'done', finishReason: 'tool_calls' };
  }
}
