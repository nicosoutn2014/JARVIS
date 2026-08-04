import { describe, expect, it } from 'vitest';
import { ChatRequestSchema, ModelProfileSchema } from '@jarvis/contracts';
import { MockProvider } from './mock.js';
import { getProfile } from './profiles.js';

describe('MockProvider', () => {
  const profile = ModelProfileSchema.parse({
    id: 'mock',
    displayName: 'Mock',
    model: 'mock',
    provider: 'mock',
  });

  it('streams a default tool_call then allows a follow-up answer', async () => {
    const provider = new MockProvider();
    const request = ChatRequestSchema.parse({
      profileId: 'mock',
      messages: [{ role: 'user', content: 'What is this project?' }],
    });
    const events = [];
    for await (const e of provider.chat(request, profile, {
      signal: new AbortController().signal,
    })) {
      events.push(e);
    }
    expect(events.some((e) => e.type === 'tool_call')).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'done', finishReason: 'tool_calls' });
  });

  it('uses enqueued scripts for deterministic CI', async () => {
    const provider = new MockProvider();
    provider.enqueue({
      events: [
        { type: 'text.delta', text: 'hola' },
        { type: 'done', finishReason: 'stop' },
      ],
    });
    const request = ChatRequestSchema.parse({
      profileId: 'mock',
      messages: [{ role: 'user', content: 'hi' }],
    });
    const texts: string[] = [];
    for await (const e of provider.chat(request, profile, {
      signal: new AbortController().signal,
    })) {
      if (e.type === 'text.delta') texts.push(e.text);
    }
    expect(texts.join('')).toBe('hola');
  });

  it('health is always ok', async () => {
    const health = await new MockProvider().health(profile);
    expect(health.ok).toBe(true);
  });
});

describe('getProfile', () => {
  it('resolves jarvis-local', () => {
    expect(getProfile('jarvis-local').model).toBe('qwen2.5-coder:7b-instruct');
  });

  it('throws on unknown ids', () => {
    expect(() => getProfile('nope')).toThrow(/Unknown/);
  });

  it('exposes the OpenCode cloud profiles', () => {
    const kimi = getProfile('opencode-kimi');
    expect(kimi.provider).toBe('opencode');
    expect(kimi.model).toBe('kimi-k2.7-code');
    expect(kimi.temperature).toBe(1);
    expect(kimi.supportsTools).toBe(true);
    expect(getProfile('opencode-deepseek').provider).toBe('opencode');
    expect(getProfile('opencode-deepseek-free').model).toBe('deepseek-v4-flash-free');
    expect(getProfile('opencode-deepseek-free').baseUrl).toMatch(/\/zen\/v1$/);
    expect(getProfile('opencode-kimi').baseUrl).toMatch(/\/zen\/go\/v1$/);
    expect(getProfile('jarvis-fast').provider).toBe('ollama');
  });
});

describe('resolveOpenCodeTemperature', () => {
  it('forces temperature 1 for Kimi K2 models', async () => {
    const { resolveOpenCodeTemperature } = await import('./opencode.js');
    expect(resolveOpenCodeTemperature('kimi-k2.7-code', 0.2)).toBe(1);
    expect(resolveOpenCodeTemperature('kimi-k2.6', 0.5)).toBe(1);
    expect(resolveOpenCodeTemperature('deepseek-v4-flash', 0.2)).toBe(0.2);
  });
});

describe('RoutingModelProvider', () => {
  it('dispatches by profile.provider', async () => {
    const { RoutingModelProvider } = await import('./routing.js');
    const ollama = new MockProvider();
    const opencode = new MockProvider();
    opencode.enqueue({
      events: [
        { type: 'text.delta', text: 'from-opencode' },
        { type: 'done', finishReason: 'stop' },
      ],
    });
    const router = new RoutingModelProvider(
      new Map([
        ['ollama', ollama],
        ['opencode', opencode],
        ['mock', ollama],
      ]),
    );
    const profile = getProfile('opencode-deepseek-free');
    const texts: string[] = [];
    for await (const e of router.chat(
      {
        profileId: profile.id,
        messages: [{ role: 'user', content: 'hi' }],
        tools: [],
      },
      profile,
      { signal: new AbortController().signal },
    )) {
      if (e.type === 'text.delta') texts.push(e.text);
    }
    expect(texts.join('')).toBe('from-opencode');
  });
});
