import { TtsProfileSchema } from '@jarvis/contracts';
import { describe, expect, it } from 'vitest';
import { assertLoopbackBaseUrl } from './loopback.js';
import { KokoroProvider } from './kokoro.js';
import { MockTtsProvider } from './mock.js';
import { speakRedacted, speakRedactedBySentence } from './speak.js';
import { splitSentences, spokenLead } from './sentences.js';

describe('assertLoopbackBaseUrl', () => {
  it('accepts loopback hosts', () => {
    expect(assertLoopbackBaseUrl('http://127.0.0.1:8880').hostname).toBe('127.0.0.1');
    expect(assertLoopbackBaseUrl('http://localhost:8880').hostname).toBe('localhost');
  });

  it('rejects non-loopback hosts', () => {
    expect(() => assertLoopbackBaseUrl('https://api.elevenlabs.io')).toThrow(/loopback/);
  });
});

describe('splitSentences', () => {
  it('chunks by sentence for Kokoro playback', () => {
    expect(splitSentences('Hello. World!')).toEqual(['Hello.', 'World!']);
    // Trailing fragment without punctuation stays on the last sentence.
    expect(splitSentences('Hello. World! Next')).toEqual(['Hello.', 'World! Next']);
    expect(spokenLead('One. Two. Three.')).toBe('One.');
  });
});

describe('MockTtsProvider', () => {
  it('yields audio and records redacted text via speakRedacted', async () => {
    const provider = new MockTtsProvider();
    const profile = TtsProfileSchema.parse({
      id: 'mock',
      displayName: 'Mock',
      provider: 'mock',
    });
    const { chunks, redacted, spokenText } = speakRedacted(
      provider,
      'Deploy with sk-abcdefghijklmnopqrstuvwxyz123456',
      profile,
      { signal: AbortSignal.timeout(1000) },
    );
    const collected: Uint8Array[] = [];
    for await (const c of chunks) collected.push(c.bytes);
    expect(collected.length).toBe(1);
    expect(redacted).toBe(true);
    expect(spokenText).toContain('[redacted]');
    expect(provider.lastSpoken).toContain('[redacted]');
    expect(provider.lastSpoken).not.toContain('sk-abc');
  });

  it('speaks sentence by sentence', async () => {
    const provider = new MockTtsProvider();
    const profile = TtsProfileSchema.parse({
      id: 'mock',
      displayName: 'Mock',
      provider: 'mock',
    });
    const events: string[] = [];
    for await (const ev of speakRedactedBySentence(provider, 'Hello there. Second line.', profile, {
      signal: AbortSignal.timeout(2000),
    })) {
      events.push(ev.type);
    }
    expect(events.filter((t) => t === 'sentence.start')).toHaveLength(2);
    expect(events.at(-1)).toBe('done');
    expect(provider.speakCalls).toBe(2);
  });
});

describe('KokoroProvider', () => {
  it('refuses non-loopback profiles before fetch', async () => {
    const provider = new KokoroProvider({
      fetch: () => Promise.reject(new Error('fetch should not run')),
    });
    const profile = TtsProfileSchema.parse({
      id: 'bad',
      displayName: 'Bad',
      provider: 'kokoro',
      baseUrl: 'https://evil.example',
    });
    await expect(
      (async () => {
        for await (const chunk of provider.speak('hi', profile, {
          signal: AbortSignal.timeout(1000),
        })) {
          void chunk;
        }
      })(),
    ).rejects.toThrow(/loopback/);
  });

  it('streams PCM chunks from a fake loopback server', async () => {
    const pcm = new Uint8Array([1, 2, 3, 4]);
    const provider = new KokoroProvider({
      fetch: () =>
        Promise.resolve(
          new Response(pcm, {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          }),
        ),
    });
    const profile = TtsProfileSchema.parse({
      id: 'jarvis-kokoro',
      displayName: 'Kokoro',
      provider: 'kokoro',
      baseUrl: 'http://127.0.0.1:8880',
    });
    const chunks: Uint8Array[] = [];
    for await (const c of provider.speak('Hello', profile, {
      signal: AbortSignal.timeout(1000),
    })) {
      chunks.push(c.bytes);
    }
    expect(chunks.length).toBe(1);
    expect(Array.from(chunks[0]!)).toEqual([1, 2, 3, 4]);
  });
});

describe('speakRedactedBySentence lookahead', () => {
  const profile = TtsProfileSchema.parse({
    id: 'p',
    displayName: 'p',
    provider: 'mock',
    voice: 'v',
  });

  /** Records when each sentence's synthesis starts, and how many run at once. */
  function trackingProvider(synthMs = 30) {
    const startOrder: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    return {
      startOrder,
      get maxInFlight() {
        return maxInFlight;
      },
      provider: {
        id: 'tracking',
        health: () =>
          Promise.resolve({
            ok: true,
            provider: 'mock' as const,
            checkedAt: new Date().toISOString(),
          }),
        async *speak(sentence: string) {
          startOrder.push(sentence);
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          try {
            await new Promise((r) => setTimeout(r, synthMs));
            yield { bytes: new Uint8Array([1, 2]), seq: 0 };
          } finally {
            inFlight -= 1;
          }
        },
      } as unknown as MockTtsProvider,
    };
  }

  async function drain(
    iterable: AsyncIterable<{ type: string; sentenceIndex: number }>,
    perSentenceDelayMs = 0,
  ): Promise<number[]> {
    const order: number[] = [];
    for await (const ev of iterable) {
      if (ev.type === 'sentence.pcm') {
        order.push(ev.sentenceIndex);
        if (perSentenceDelayMs > 0) await new Promise((r) => setTimeout(r, perSentenceDelayMs));
      }
    }
    return order;
  }

  const four = 'Uno uno. Dos dos. Tres tres. Cuatro cuatro.';

  it('emits sentences in order', async () => {
    const t = trackingProvider();
    const order = await drain(
      speakRedactedBySentence(t.provider, four, profile, {
        signal: new AbortController().signal,
      }),
    );
    expect(order).toEqual([0, 1, 2, 3]);
  });

  // Kokoro contends rather than pipelines, so overlapping requests made
  // time-to-first-audio nearly 3x worse. Synthesis must stay serial.
  it('never synthesizes two sentences at once', async () => {
    const t = trackingProvider();
    await drain(
      speakRedactedBySentence(t.provider, four, profile, {
        signal: new AbortController().signal,
      }),
      20,
    );
    expect(t.maxInFlight).toBe(1);
  });

  // The point of the feature: a slow listener must not stall synthesis.
  it('keeps synthesizing while the listener is still playing', async () => {
    const t = trackingProvider(10);
    const iterable = speakRedactedBySentence(t.provider, four, profile, {
      signal: new AbortController().signal,
    });
    const it2 = iterable[Symbol.asyncIterator]();
    // Pull just the first sentence's audio, then wait without consuming more.
    let ev = await it2.next();
    while (!ev.done && ev.value.type !== 'sentence.pcm') ev = await it2.next();
    await new Promise((r) => setTimeout(r, 80));
    // Sentence 1 must already have been started by the producer.
    expect(t.startOrder.length).toBeGreaterThanOrEqual(2);
    await it2.return?.(undefined);
  });

  // Bounded, or a long reply would synthesize itself entirely up front.
  it('stays within the lookahead window', async () => {
    const t = trackingProvider(10);
    const iterable = speakRedactedBySentence(t.provider, four, profile, {
      signal: new AbortController().signal,
    });
    const it2 = iterable[Symbol.asyncIterator]();
    let ev = await it2.next();
    while (!ev.done && ev.value.type !== 'sentence.pcm') ev = await it2.next();
    await new Promise((r) => setTimeout(r, 120));
    // With one consumed and a lookahead of one, sentence 3 must not have begun.
    expect(t.startOrder.length).toBeLessThanOrEqual(3);
    await it2.return?.(undefined);
  });

  it('stops producing once cancelled', async () => {
    const t = trackingProvider(10);
    const ac = new AbortController();
    const iterable = speakRedactedBySentence(t.provider, four, profile, { signal: ac.signal });
    const it2 = iterable[Symbol.asyncIterator]();
    let ev = await it2.next();
    while (!ev.done && ev.value.type !== 'sentence.pcm') ev = await it2.next();
    ac.abort();
    await it2.return?.(undefined);
    const started = t.startOrder.length;
    await new Promise((r) => setTimeout(r, 120));
    expect(t.startOrder.length).toBe(started);
  });

  it('surfaces a synthesis failure instead of hanging', async () => {
    const failing = {
      id: 'failing',
      health: () =>
        Promise.resolve({
          ok: true,
          provider: 'mock' as const,
          checkedAt: new Date().toISOString(),
        }),
      // eslint-disable-next-line @typescript-eslint/require-await
      async *speak(sentence: string) {
        if (sentence.startsWith('Dos')) throw new Error('synth_failed');
        yield { bytes: new Uint8Array([1]), seq: 0 };
      },
    } as unknown as MockTtsProvider;

    await expect(
      drain(
        speakRedactedBySentence(failing, four, profile, { signal: new AbortController().signal }),
      ),
    ).rejects.toThrow(/synth_failed/);
  });
});
