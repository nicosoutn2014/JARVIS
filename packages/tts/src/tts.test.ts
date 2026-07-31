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
