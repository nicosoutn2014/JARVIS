import { TtsProfileSchema } from '@jarvis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createTtsProvider } from './factory.js';
import { FishAudioProvider } from './fish.js';
import { assertLoopbackBaseUrl } from './loopback.js';
import { KokoroProvider } from './kokoro.js';
import { MockTtsProvider } from './mock.js';
import { speakRedacted, speakRedactedBySentence } from './speak.js';
import {
  sanitizeForSpeech,
  splitOversizedSentence,
  splitSentences,
  spokenLead,
  textForSpeech,
} from './sentences.js';
import { extractWavPcm16 } from './system.js';

afterEach(() => {
  delete process.env['JARVIS_TTS'];
  delete process.env['FISH_API_KEY'];
  delete process.env['JARVIS_FISH_REFERENCE_ID'];
  delete process.env['JARVIS_FISH_MODEL'];
});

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

  it('does not split on file-extension dots', () => {
    expect(splitSentences('Fix server.ts next. Then ship.')).toEqual([
      'Fix server.ts next.',
      'Then ship.',
    ]);
  });
});

describe('textForSpeech', () => {
  it('speaks short multi-sentence conversational replies in full', () => {
    const reply = "Hey, I'm doing well. Tell me what can I do for you today?";
    expect(textForSpeech(reply)).toBe(reply);
  });

  it('speaks short Spanish conversational replies in full', () => {
    const reply = 'Todo bien. Decime en qué te puedo ayudar hoy.';
    expect(textForSpeech(reply)).toBe(reply);
  });

  it('sanitizes paths and hashes instead of reading them aloud', () => {
    const spoken = textForSpeech(
      'Hay un error de tipos en `apps/desktop/src/server.ts` tras el commit a1b2c3d.',
    );
    expect(spoken).toContain('server.ts');
    expect(spoken).not.toContain('apps/desktop');
    expect(spoken).not.toContain('a1b2c3d');
  });

  it('speaks long replies in full (no 900-char / 4-sentence dump cut)', () => {
    const dump = [
      'Two failing tests in the auth module.',
      'Failures are in `apps/desktop/src/App.test.tsx` and `services/core/src/server.ts`.',
      'Commit deadbeef shows the regression in the permission evaluator.',
      'Stack traces and diffs are in the panel with the full command output.',
      'I can patch the evaluator next if you approve the write.',
      '',
      '- more',
      '- bullets',
      '- here',
    ].join('\n');
    const spoken = textForSpeech(dump);
    expect(spoken).toMatch(/failing tests|auth module/i);
    expect(spoken).toMatch(/patch the evaluator/i);
    expect(spoken).toMatch(/more/);
    expect(spoken).not.toContain('apps/desktop');
    expect(spoken.split(/(?<=[.!?])\s+/).length).toBeGreaterThan(4);
  });

  it('drops Written details tails but keeps the full spoken prose before them', () => {
    const reply = [
      'The MP integration service is a NestJS API on Node with MongoDB.',
      'It uses the Mercado Pago SDK.',
      '',
      '**Written details**',
      '- NestJS 11',
      '- mercadopago ^2.8.0',
    ].join('\n');
    const spoken = textForSpeech(reply);
    expect(spoken).toMatch(/NestJS API/i);
    expect(spoken).toMatch(/Mercado Pago SDK/i);
    expect(spoken).not.toMatch(/mercadopago \^/);
  });

  it('does not cut a long conversational strategy answer mid-way', () => {
    const reply =
      'Given where we are — 70 approved chefs but only one booking this week — the next chefs should come from converting the pipeline we already paid to acquire, not just more top-of-funnel ads. ' +
      'I’d focus on three levers: first, rescue stalled signups — anyone who started a cook profile but never finished background check, documents, or MercadoPago connection. ' +
      'We already have the email reminder rails from FEAT-014 and the GoHighLevel phone webhook from FEAT-095, so the play is to tighten the sequence and maybe add a human nudge for high-intent ones. ' +
      'Second, turn current chefs into recruiters — a referral reward when the invited chef completes their first paid booking is usually the cheapest supply growth in a two-sided marketplace. ' +
      'Third, make the earnings story visible — shareable profile links and the public preview let chefs market themselves. ' +
      'Want me to pull the actual funnel numbers so we can size the rescue opportunity?';
    expect(reply.length).toBeGreaterThan(900);
    const spoken = textForSpeech(reply);
    expect(spoken).toMatch(/two-sided marketplace/i);
    expect(spoken).toMatch(/funnel numbers/i);
    expect(spoken).toMatch(/top-of-funnel/i);
  });

  it('splits oversized sentences for provider chunking', () => {
    const long = `${'word '.repeat(600)}.`;
    const parts = splitOversizedSentence(long, 200);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 200)).toBe(true);
    expect(parts.join(' ').replace(/\s+/g, ' ').trim()).toBe(long.replace(/\s+/g, ' ').trim());
  });

  it('speaks a full multi-sentence conversational answer with no char ceiling', () => {
    const reply =
      'There\'s no "CC planning" skill in this repo — the only project skills are cc-task (ClickUp) and cc-incident (Sentry/CloudWatch). ' +
      'What you saw as "CC spec" is real but it\'s a slash command, not a skill: cc-spec is phase one of the SDD lifecycle that turns a request into the 01-04 spec and stops for your approval. ' +
      'A "planning" skill you saw in the picker is probably Claude Code\'s built-in one, since nothing named planning exists in the workspace.';
    const spoken = textForSpeech(reply);
    expect(spoken).toMatch(/approval/i);
    expect(spoken).toMatch(/workspace/i);
    expect(spoken).toContain('Claude Code');
  });

  it('speaks substance sentences and skips orchestration meta', () => {
    const reply = [
      'The discovery agent got cut off mid-investigation, so let me have the coding specialist pull the facts.',
      'Both specialists came back empty, so I will pull the facts directly from the manifests.',
      'NestJS 11 plus TypeScript on Node 20, with MongoDB via Mongoose and the official Mercado Pago SDK.',
      'It is containerized and deployed as an ECS service on AWS.',
      '',
      '• **Runtime:** Node 20',
      '• **Database:** MongoDB via mongoose 8',
      '• **Deploy:** ECS',
    ].join('\n');
    const spoken = textForSpeech(reply);
    expect(spoken).toMatch(/NestJS 11/i);
    expect(spoken).toMatch(/Mongoose/i);
    expect(spoken).toMatch(/ECS/i);
    expect(spoken).not.toMatch(/discovery agent|specialist|came back empty/i);
    expect(spoken.endsWith('…')).toBe(false);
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

describe('createTtsProvider', () => {
  it('defaults to Kokoro', () => {
    expect(createTtsProvider().id).toBe('kokoro');
  });

  it('selects Fish when JARVIS_TTS=fish', () => {
    process.env['JARVIS_TTS'] = 'fish';
    process.env['FISH_API_KEY'] = 'test-key';
    expect(createTtsProvider().id).toBe('fish');
  });

  it('forceMock wins over env', () => {
    process.env['JARVIS_TTS'] = 'fish';
    expect(createTtsProvider({ forceMock: true }).id).toBe('mock');
  });
});

describe('FishAudioProvider', () => {
  const fishProfile = TtsProfileSchema.parse({
    id: 'jarvis-fish',
    displayName: 'Fish',
    provider: 'fish',
    baseUrl: 'https://api.fish.audio',
    endpoint: '/v1/tts',
    model: 's2.1-pro-free',
    voice: 'voice-ref-123',
    responseFormat: 'pcm',
    sampleRate: 24_000,
  });

  it('health fails without API key', async () => {
    const provider = new FishAudioProvider({ apiKey: '' });
    const health = await provider.health(fishProfile);
    expect(health.ok).toBe(false);
    expect(health.error).toMatch(/FISH_API_KEY/);
  });

  it('posts PCM request and streams body chunks', async () => {
    const seen: { url: string; headers: Headers; body: unknown }[] = [];
    const pcm = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const provider = new FishAudioProvider({
      apiKey: 'secret-key',
      model: 's2.1-pro-free',
      fetch: (input, init) => {
        seen.push({
          url: String(input),
          headers: new Headers(init?.headers),
          body: JSON.parse(String(init?.body)) as unknown,
        });
        return Promise.resolve(
          new Response(pcm, {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          }),
        );
      },
    });

    const chunks: number[] = [];
    for await (const c of provider.speak('Hello Jarvis', fishProfile, {
      signal: AbortSignal.timeout(1000),
    })) {
      chunks.push(...c.bytes);
    }

    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('https://api.fish.audio/v1/tts');
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer secret-key');
    expect(seen[0]!.headers.get('model')).toBe('s2.1-pro-free');
    expect(seen[0]!.body).toMatchObject({
      text: 'Hello Jarvis',
      reference_id: 'voice-ref-123',
      format: 'pcm',
      sample_rate: 24_000,
      latency: 'balanced',
    });
    expect(chunks).toEqual([1, 2, 3, 4, 5, 6]);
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

describe('extractWavPcm16', () => {
  it('reads the data chunk from a minimal WAVE', () => {
    const pcm = new Uint8Array([0, 1, 2, 3, 4, 5]);
    const header = new Uint8Array(44);
    const view = new DataView(header.buffer);
    header.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
    view.setUint32(4, 36 + pcm.length, true);
    header.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
    header.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 24_000, true);
    view.setUint32(28, 48_000, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    header.set([0x64, 0x61, 0x74, 0x61], 36); // data
    view.setUint32(40, pcm.length, true);
    const file = new Uint8Array(header.length + pcm.length);
    file.set(header, 0);
    file.set(pcm, 44);
    expect(Array.from(extractWavPcm16(file))).toEqual(Array.from(pcm));
  });
});
