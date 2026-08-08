import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createModelRuntime } from './runtime.js';

const ENV_KEYS = [
  'JARVIS_MODEL_PROVIDER',
  'JARVIS_MODEL_PROFILE',
  'OPENCODE_API_KEY',
  'OPENCODE_MODEL',
  'OPENCODE_BASE_URL',
] as const;

describe('createModelRuntime provider selection', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });
  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('defaults to a routing provider with the jarvis-local profile', () => {
    const rt = createModelRuntime();
    expect(rt.provider.id).toBe('routing');
    expect(rt.profile.id).toBe('jarvis-local');
    expect(rt.openCodeAvailable).toBe(false);
  });

  it('selects OpenCode + Kimi when JARVIS_MODEL_PROVIDER=opencode', () => {
    process.env['JARVIS_MODEL_PROVIDER'] = 'opencode';
    process.env['OPENCODE_API_KEY'] = 'sk-test';
    const rt = createModelRuntime();
    expect(rt.provider.id).toBe('routing');
    expect(rt.profile.id).toBe('opencode-kimi');
    expect(rt.profile.model).toBe('kimi-k2.7-code');
    expect(rt.openCodeAvailable).toBe(true);
  });

  it('honors an explicit opencode profile and OPENCODE_MODEL override', () => {
    process.env['JARVIS_MODEL_PROFILE'] = 'opencode-deepseek';
    process.env['OPENCODE_API_KEY'] = 'sk-test';
    process.env['OPENCODE_MODEL'] = 'deepseek-v4-flash';
    const rt = createModelRuntime();
    expect(rt.provider.id).toBe('routing');
    expect(rt.profile.model).toBe('deepseek-v4-flash');
  });

  it('selects Grok 4.5 via opencode-grok profile', () => {
    process.env['JARVIS_MODEL_PROFILE'] = 'opencode-grok';
    process.env['OPENCODE_API_KEY'] = 'sk-test';
    const rt = createModelRuntime();
    expect(rt.profile.id).toBe('opencode-grok');
    expect(rt.profile.model).toBe('grok-4.5');
    expect(rt.resolveProfile('opencode-grok').model).toBe('grok-4.5');
  });

  it('falls back to a local profile when OpenCode is selected without an API key', () => {
    process.env['JARVIS_MODEL_PROVIDER'] = 'opencode';
    const rt = createModelRuntime();
    expect(rt.provider.id).toBe('routing');
    expect(rt.openCodeAvailable).toBe(false);
    expect(rt.profile.provider).toBe('ollama');
    expect(rt.resolveProfile('opencode-deepseek-free').provider).toBe('ollama');
  });
});
