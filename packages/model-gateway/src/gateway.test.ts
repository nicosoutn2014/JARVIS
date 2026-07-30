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
    expect(getProfile('jarvis-local').model).toBe('qwen3:8b');
  });

  it('throws on unknown ids', () => {
    expect(() => getProfile('nope')).toThrow(/Unknown/);
  });
});
