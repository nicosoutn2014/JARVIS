/**
 * Optional local embeddings for memory retrieval. Disabled by default —
 * Prompt 9 keeps FTS as the primary path (plan §8).
 */
export interface EmbeddingProvider {
  readonly id: string;
  embed(texts: string[]): Promise<number[][]>;
}

export class DisabledEmbeddingProvider implements EmbeddingProvider {
  readonly id = 'disabled';

  embed(texts: string[]): Promise<number[][]> {
    void texts;
    return Promise.reject(new Error('Local embeddings are disabled'));
  }
}

export function embeddingsEnabled(): boolean {
  return process.env['JARVIS_MEMORY_EMBEDDINGS'] === '1';
}
