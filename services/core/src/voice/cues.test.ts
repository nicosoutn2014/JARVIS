import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createVoiceCueController, looksLikeBusinessBriefAsk } from './runtime.js';
import type { TtsRuntime } from '../tts/runtime.js';

function mockTts(): TtsRuntime & { spoken: string[] } {
  const spoken: string[] = [];
  return {
    spoken,
    async *speak(req: { text: string }) {
      spoken.push(req.text);
      yield { type: 'tts.completed' as const, latencyMs: 1, sentences: 1, redacted: false };
    },
    stop: vi.fn(),
    subscribe: () => () => undefined,
    profile: async () => ({}) as never,
    health: async () => ({ ok: true, provider: 'mock' }),
    providerId: async () => 'mock',
  } as unknown as TtsRuntime & { spoken: string[] };
}

describe('createVoiceCueController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not ACK before the deferred window', () => {
    const tts = mockTts();
    const cues = createVoiceCueController(tts, { deferredAckMs: 3_000 });
    vi.advanceTimersByTime(2_900);
    expect(tts.spoken).toHaveLength(0);
    cues.dispose();
  });

  it('ACKs once after the deferred window if still thinking', () => {
    const tts = mockTts();
    const cues = createVoiceCueController(tts, { deferredAckMs: 3_000 });
    vi.advanceTimersByTime(3_000);
    expect(tts.spoken).toHaveLength(1);
    cues.dispose();
  });

  it('suppresses deferred ACK when the answer starts first', () => {
    const tts = mockTts();
    const cues = createVoiceCueController(tts, { deferredAckMs: 3_000 });
    cues.onAnswerStarted();
    vi.advanceTimersByTime(4_000);
    expect(tts.spoken).toHaveLength(0);
    cues.dispose();
  });

  it('ACKs immediately on tool/delegate and ignores later deferred timer', () => {
    const tts = mockTts();
    const cues = createVoiceCueController(tts, { deferredAckMs: 3_000 });
    cues.onToolOrDelegate();
    expect(tts.spoken).toHaveLength(1);
    cues.onToolOrDelegate();
    expect(tts.spoken).toHaveLength(1);
    vi.advanceTimersByTime(4_000);
    expect(tts.spoken).toHaveLength(1);
    cues.dispose();
  });

  it('does not ACK after dispose even if timer fires', () => {
    const tts = mockTts();
    const cues = createVoiceCueController(tts, { deferredAckMs: 3_000 });
    cues.dispose();
    vi.advanceTimersByTime(4_000);
    expect(tts.spoken).toHaveLength(0);
  });
});

describe('looksLikeBusinessBriefAsk', () => {
  it('matches common board asks', () => {
    expect(looksLikeBusinessBriefAsk('cómo va el negocio')).toBe(true);
    expect(looksLikeBusinessBriefAsk("how's the business")).toBe(true);
    expect(looksLikeBusinessBriefAsk("how's the app doing")).toBe(true);
    expect(looksLikeBusinessBriefAsk('brief me')).toBe(true);
    expect(looksLikeBusinessBriefAsk('thanks')).toBe(false);
  });
});
