import { ModelProfileSchema, type ModelProfile } from '@jarvis/contracts';

/** Default profiles — call sites select by id, never by raw model string. */
export const DEFAULT_PROFILES: readonly ModelProfile[] = [
  ModelProfileSchema.parse({
    id: 'jarvis-local',
    displayName: 'Jarvis (local)',
    model: 'qwen3:8b',
    provider: 'ollama',
    temperature: 0.2,
    // ~24k chars of retrieved content is ~7k tokens, which has to fit inside
    // numCtx alongside the system prompt, history and the reply.
    maxContextChars: 24_000,
    numCtx: 12_288,
    timeoutMs: 120_000,
    supportsTools: true,
    think: false,
    keepAlive: '30m',
  }),
  ModelProfileSchema.parse({
    id: 'mock',
    displayName: 'Mock (tests)',
    model: 'mock',
    provider: 'mock',
    temperature: 0,
    maxContextChars: 8_000,
    timeoutMs: 5_000,
    supportsTools: true,
    think: false,
    keepAlive: '0',
  }),
];

export function getProfile(
  id: string,
  profiles: readonly ModelProfile[] = DEFAULT_PROFILES,
): ModelProfile {
  const found = profiles.find((p) => p.id === id);
  if (!found) {
    throw new Error(`Unknown model profile: ${id}`);
  }
  return found;
}
