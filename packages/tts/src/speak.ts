import type { TtsProfile } from '@jarvis/contracts';
import type { AudioChunk, SpeakOptions, TTSProvider } from './provider.js';
import { redactForSpeech } from './redact.js';
import { splitSentences } from './sentences.js';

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
 * Sentence-chunked synthesis for Kokoro (ADR 0006). One provider request per
 * sentence so playback can start before the full utterance is ready.
 */
export async function* speakRedactedBySentence(
  provider: TTSProvider,
  text: string,
  profile: TtsProfile,
  options: SpeakOptions,
): AsyncIterable<SentenceSpeakEvent> {
  const { text: safe, count, rules } = redactForSpeech(text);
  const sentences = splitSentences(safe);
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
    for await (const chunk of provider.speak(sentence, profile, options)) {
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
}
