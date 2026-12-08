import { ModelProfileSchema, type ModelProfile } from '@jarvis/contracts';
import { OPENCODE_GO_BASE_URL, OPENCODE_ZEN_BASE_URL } from './opencode.js';

/** Default profiles — call sites select by id, never by raw model string. */
export const DEFAULT_PROFILES: readonly ModelProfile[] = [
  ModelProfileSchema.parse({
    id: 'jarvis-local',
    displayName: 'Jarvis (local)',
    // qwen2.5-coder is code- and tool-call-tuned; markedly better at agentic
    // file exploration than the generic qwen3:8b. The 7B fits ~16 GB unified
    // memory with room for a wider context (see numCtx below). It is not a
    // reasoning model, so `think` stays off (the param is a no-op for it).
    model: 'qwen2.5-coder:7b-instruct',
    provider: 'ollama',
    temperature: 0.2,
    // Bounded on purpose: prompt-eval time (not model size) dominates latency on
    // a 16 GB M1. Feeding a whole 30k-char tool result back pushed a follow-up
    // round to ~8k prompt tokens / ~54s. ~14k chars (~4k tokens) keeps rounds
    // responsive while still carrying real evidence.
    maxContextChars: 14_000,
    // 12K fits the typical 3–5k-token prompt with headroom and keeps the KV
    // cache small enough to avoid memory pressure on 16 GB (16K made eval slower
    // for no quality gain once tool results are trimmed).
    numCtx: 12_288,
    timeoutMs: 120_000,
    supportsTools: true,
    think: false,
    keepAlive: '30m',
  }),
  // Cloud (paid) profiles via an OpenAI-compatible gateway (OpenCode Zen).
  // Requests LEAVE the machine — opt in with JARVIS_MODEL_PROFILE + OPENCODE_API_KEY.
  // Model ids on these gateways change often; override with OPENCODE_MODEL if the
  // default 404s. Big context + fast cloud inference make the tool loop snappy.
  ModelProfileSchema.parse({
    id: 'opencode-kimi',
    displayName: 'Kimi K2.7 Code (OpenCode Go)',
    // Go subscription — Jarvis + Coding. Others on Go: kimi-k3, kimi-k2.6.
    // Moonshot Kimi K2.* only accepts temperature=1 (400 otherwise).
    model: 'kimi-k2.7-code',
    provider: 'opencode',
    baseUrl: OPENCODE_GO_BASE_URL,
    temperature: 1,
    maxContextChars: 48_000,
    numCtx: 32_768,
    timeoutMs: 120_000,
    supportsTools: true,
    think: false,
    keepAlive: '0',
  }),
  ModelProfileSchema.parse({
    id: 'opencode-kimi-vision',
    displayName: 'Kimi K2.5 Vision (OpenCode Go)',
    // Same model Click&Chef ai-agent uses for image moderation (POLICY_VISION_MODEL).
    // k2.7-code is text/tools-only; k2.5 accepts OpenAI image_url parts.
    model: 'kimi-k2.5',
    provider: 'opencode',
    baseUrl: OPENCODE_GO_BASE_URL,
    temperature: 1,
    maxContextChars: 24_000,
    numCtx: 32_768,
    timeoutMs: 60_000,
    supportsTools: false,
    supportsVision: true,
    think: false,
    keepAlive: '0',
  }),
  ModelProfileSchema.parse({
    id: 'opencode-grok',
    displayName: 'Grok 4.5 (OpenCode Go)',
    // Go subscription — xAI Grok 4.5 (model id `grok-4.5`). Tighter Go rate
    // limits than Kimi (~120 req / 5h); opt in with JARVIS_MODEL_PROFILE.
    model: 'grok-4.5',
    provider: 'opencode',
    baseUrl: OPENCODE_GO_BASE_URL,
    temperature: 0.2,
    maxContextChars: 64_000,
    numCtx: 65_536,
    timeoutMs: 180_000,
    supportsTools: true,
    supportsVision: true,
    think: false,
    keepAlive: '0',
  }),
  ModelProfileSchema.parse({
    id: 'opencode-deepseek',
    displayName: 'DeepSeek Flash (OpenCode Go)',
    // Paid Flash on Go quotas (when free Zen is unavailable / you want Go routing).
    model: 'deepseek-v4-flash',
    provider: 'opencode',
    baseUrl: OPENCODE_GO_BASE_URL,
    temperature: 0.2,
    maxContextChars: 48_000,
    numCtx: 32_768,
    timeoutMs: 120_000,
    supportsTools: true,
    think: false,
    keepAlive: '0',
  }),
  ModelProfileSchema.parse({
    id: 'opencode-deepseek-free',
    displayName: 'DeepSeek Flash Free (OpenCode Zen)',
    // Zen free tier — Spec / Stats / Discovery / Docs / Web. Does not burn Go quota.
    model: 'deepseek-v4-flash-free',
    provider: 'opencode',
    baseUrl: OPENCODE_ZEN_BASE_URL,
    temperature: 0.2,
    maxContextChars: 48_000,
    numCtx: 32_768,
    timeoutMs: 120_000,
    supportsTools: true,
    think: false,
    keepAlive: '0',
  }),
  ModelProfileSchema.parse({
    id: 'jarvis-fast',
    displayName: 'Jarvis Fast (local)',
    // Small local model for routing / light specialists when OpenCode is offline.
    model: 'qwen3:4b',
    provider: 'ollama',
    temperature: 0.2,
    maxContextChars: 12_000,
    numCtx: 8_192,
    timeoutMs: 90_000,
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
