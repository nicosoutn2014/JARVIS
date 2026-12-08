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
    expect(getProfile('opencode-grok').model).toBe('grok-4.5');
    expect(getProfile('opencode-grok').supportsVision).toBe(true);
    expect(getProfile('opencode-kimi').supportsVision).toBe(false);
    expect(getProfile('opencode-kimi-vision').model).toBe('kimi-k2.5');
    expect(getProfile('opencode-kimi-vision').supportsVision).toBe(true);
    expect(getProfile('opencode-grok').baseUrl).toMatch(/\/zen\/go\/v1$/);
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

describe('isRetryableOpenCodeStatus', () => {
  it('retries gateway capacity / rate-limit statuses', async () => {
    const { isRetryableOpenCodeStatus } = await import('./opencode.js');
    expect(isRetryableOpenCodeStatus(503)).toBe(true);
    expect(isRetryableOpenCodeStatus(429)).toBe(true);
    expect(isRetryableOpenCodeStatus(502)).toBe(true);
    expect(isRetryableOpenCodeStatus(400)).toBe(false);
    expect(isRetryableOpenCodeStatus(401)).toBe(false);
  });
});

describe('toOpenAiMessages empty assistant guard', () => {
  it('never sends empty assistant content (OpenCode/Kimi 400)', async () => {
    const { toOpenAiMessages, assistantContentForOpenCode } = await import('./opencode.js');
    expect(assistantContentForOpenCode('', true)).toBe(' ');
    expect(assistantContentForOpenCode('', false)).toBe('(continuing)');
    expect(assistantContentForOpenCode('Hello', false)).toBe('Hello');

    const mapped = toOpenAiMessages([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: '' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'c1', name: 'list_files', arguments: { path: '.' } }],
      },
    ]);
    expect(mapped[1]).toMatchObject({ role: 'assistant', content: '(continuing)' });
    expect(mapped[2]).toMatchObject({ role: 'assistant', content: ' ' });
    expect((mapped[2] as { tool_calls?: unknown[] }).tool_calls).toHaveLength(1);
    expect(
      (mapped[2] as { reasoning_content?: string }).reasoning_content,
    ).toBeUndefined();
  });

  it('round-trips reasoning_content for DeepSeek tool-call turns', async () => {
    const { toOpenAiMessages, needsDeepseekReasoningContent } = await import('./opencode.js');
    expect(needsDeepseekReasoningContent('deepseek-v4-flash-free')).toBe(true);
    expect(needsDeepseekReasoningContent('kimi-k2.7-code')).toBe(false);

    const mapped = toOpenAiMessages(
      [
        { role: 'user', content: 'search' },
        {
          role: 'assistant',
          content: '',
          reasoningContent: 'need web_search',
          toolCalls: [{ id: 'c1', name: 'web_search', arguments: { q: 'x' } }],
        },
        { role: 'tool', content: '{"ok":true}', toolCallId: 'c1', name: 'web_search' },
      ],
      { roundTripReasoning: true },
    );
    expect(mapped[1]).toMatchObject({
      role: 'assistant',
      reasoning_content: 'need web_search',
    });
    // Presence required even when capture missed the stream.
    const empty = toOpenAiMessages(
      [
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'c2', name: 'web_search', arguments: {} }],
        },
      ],
      { roundTripReasoning: true },
    );
    expect(empty[0]).toMatchObject({ reasoning_content: '' });
  });

  it('maps user images to OpenAI image_url parts', async () => {
    const { toOpenAiMessages } = await import('./opencode.js');
    const mapped = toOpenAiMessages([
      {
        role: 'user',
        content: 'what is this?',
        images: [{ mime: 'image/png', data: 'AAA', name: 'shot.png' }],
      },
    ]);
    expect(mapped[0]).toMatchObject({
      role: 'user',
      content: [
        { type: 'text', text: 'what is this?' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
      ],
    });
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
