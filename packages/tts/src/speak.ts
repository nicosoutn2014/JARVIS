import type { TtsProfile } from '@jarvis/contracts';
import type { AudioChunk, SpeakOptions, TTSProvider } from './provider.js';
import { redactForSpeech } from './redact.js';
import { splitOversizedSentence, splitSentences } from './sentences.js';

export interface SpeakResult {
  redacted: boolean;
  rules: string[];
  /** Final text actually sent to the provider (after redaction). */
  spokenText: string;
  chunks: AsyncIterable<AudioChunk>;
}

export interface SentenceSpeakEvent {
  type: 'sentence.start' | 'sentence.pcm' | 'sentence.end' | 'done';
  sentenceIndex: number;
  sentenceCount: number;
  text?: string;
  chunk?: AudioChunk;
  redacted: boolean;
  rules: string[];
}

/**
 * Single entry for synthesis: redact secrets, then stream audio from the
 * provider. Callers must never bypass this for user-facing speech.
 */
export function speakRedacted(
  provider: TTSProvider,
  text: string,
  profile: TtsProfile,
  options: SpeakOptions,
): SpeakResult {
  const { text: safe, count, rules } = redactForSpeech(text);
  return {
    redacted: count > 0,
    rules,
    spokenText: safe,
    chunks: provider.speak(safe, profile, options),
  };
}

/**
 * How far ahead of the listener synthesis is allowed to run, in sentences.
 * One is enough to cover a gap; more only buffers audio a cancellation would
 * throw away.
 */
const LOOKAHEAD = 1;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  // Nobody may ever await this slot (early cancel); do not let it become an
  // unhandled rejection. Awaiting it later still rethrows.
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

async function collectSentence(
  provider: TTSProvider,
  sentence: string,
  profile: TtsProfile,
  options: SpeakOptions,
): Promise<AudioChunk[]> {
  const chunks: AudioChunk[] = [];
  for await (const chunk of provider.speak(sentence, profile, options)) {
    chunks.push(chunk);
  }
  return chunks;
}

/**
 * Sentence-chunked synthesis for Kokoro (ADR 0006), producing ahead of the
 * listener.
 *
 * Synthesis runs in its own loop, strictly one sentence at a time, and keeps
 * going while the consumer is still playing earlier audio. Two properties make
 * this the right shape, and both were measured rather than assumed:
 *
 * - **Serial, not concurrent.** Kokoro does not pipeline: issuing sentence N+1
 *   while N is still synthesizing makes them contend, and time-to-first-audio
 *   went from 3.3 s to 8.9 s when tried that way.
 * - **Decoupled from consumption.** Pulling synthesis from the consumer means
 *   sentence N+1 only starts once N has finished *playing*. With a realtime
 *   listener that produced 10.5 s of silence across a 13.4 s utterance.
 *
 * Production stays at most `LOOKAHEAD` sentences ahead of what has been
 * consumed, so a long reply does not synthesize itself entirely up front.
 */
export async function* speakRedactedBySentence(
  provider: TTSProvider,
  text: string,
  profile: TtsProfile,
  options: SpeakOptions,
): AsyncIterable<SentenceSpeakEvent> {
  const { text: safe, count, rules } = redactForSpeech(text);
  // Sentence chunks in order; oversized sentences are split further so Fish/Kokoro
  // stay under a comfortable per-request size. Playback order is preserved.
  const sentences = splitSentences(safe).flatMap((s) => splitOversizedSentence(s));
  const redacted = count > 0;
  if (sentences.length === 0) {
    yield {
      type: 'done',
      sentenceIndex: 0,
      sentenceCount: 0,
      redacted,
      rules,
    };
    return;
  }

  const slots = sentences.map(() => deferred<AudioChunk[]>());
  let consumed = 0;
  let stopped = false;
  let wakeProducer: (() => void) | undefined;
  const nudge = (): void => {
    wakeProducer?.();
    wakeProducer = undefined;
  };

  const producer = (async () => {
    for (let i = 0; i < sentences.length; i++) {
      while (i - consumed > LOOKAHEAD && !stopped && !options.signal.aborted) {
        await new Promise<void>((resolve) => {
          wakeProducer = resolve;
        });
      }
      if (stopped || options.signal.aborted) {
        const cancelled = new Error('cancelled');
        for (let j = i; j < slots.length; j++) slots[j]!.reject(cancelled);
        return;
      }
      try {
        slots[i]!.resolve(await collectSentence(provider, sentences[i]!, profile, options));
      } catch (err: unknown) {
        // Fail this sentence and everything after it, so the consumer surfaces
        // the error in order instead of hanging on a slot nobody will fill.
        for (let j = i; j < slots.length; j++) slots[j]!.reject(err);
        return;
      }
    }
  })();
  producer.catch(() => undefined);

  try {
    for (let i = 0; i < sentences.length; i++) {
      if (options.signal.aborted) return;
      const sentence = sentences[i]!;
      yield {
        type: 'sentence.start',
        sentenceIndex: i,
        sentenceCount: sentences.length,
        text: sentence,
        redacted,
        rules,
      };

      for (const chunk of await slots[i]!.promise) {
        if (options.signal.aborted) return;
        yield {
          type: 'sentence.pcm',
          sentenceIndex: i,
          sentenceCount: sentences.length,
          chunk,
          redacted,
          rules,
        };
      }

      consumed = i + 1;
      nudge();

      yield {
        type: 'sentence.end',
        sentenceIndex: i,
        sentenceCount: sentences.length,
        text: sentence,
        redacted,
        rules,
      };
    }

    yield {
      type: 'done',
      sentenceIndex: sentences.length - 1,
      sentenceCount: sentences.length,
      redacted,
      rules,
    };
  } finally {
    // Whether we finished, threw, or the consumer walked away, release the
    // producer so it cannot sit waiting on a window that will never move.
    stopped = true;
    nudge();
  }
}
