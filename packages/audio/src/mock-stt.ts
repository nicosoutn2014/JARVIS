import type { VoiceLanguage, VoiceProviderHealth } from '@jarvis/contracts';
import type { SpeechToTextProvider, TranscriptResult } from './providers.js';

export interface MockSttOptions {
  /** Fixed transcript when not using injectTranscript. */
  text?: string;
  language?: VoiceLanguage;
  latencyMs?: number;
}

/**
 * Deterministic STT for tests. Never shells out; never writes audio to disk.
 */
export class MockSpeechToTextProvider implements SpeechToTextProvider {
  readonly id = 'mock-stt';
  private readonly defaultText: string;
  private readonly language: VoiceLanguage;
  private readonly latencyMs: number;
  injectTranscript: string | undefined;

  constructor(options: MockSttOptions = {}) {
    this.defaultText = options.text ?? 'What is this project?';
    this.language = options.language ?? 'en';
    this.latencyMs = options.latencyMs ?? 5;
  }

  health(): Promise<VoiceProviderHealth> {
    return Promise.resolve({ ok: true, provider: this.id, detail: 'deterministic' });
  }

  async transcribe(
    _pcm: Int16Array,
    _sampleRate: number,
    signal: AbortSignal,
  ): Promise<TranscriptResult> {
    await Promise.resolve();
    if (signal.aborted) throw new Error('cancelled');
    const text = this.injectTranscript ?? this.defaultText;
    this.injectTranscript = undefined;
    return {
      text,
      language: detectLanguageHeuristic(text) ?? this.language,
      latencyMs: this.latencyMs,
    };
  }
}

/** Rough language guess from transcript text — Whisper engines report their own. */
export function detectLanguageHeuristic(text: string): VoiceLanguage | undefined {
  const t = text.toLowerCase();
  if (/[áéíóúñ¿¡]/.test(t) || /\b(qué|que|cómo|como|proyecto|dormir|duerme)\b/.test(t)) {
    return 'es';
  }
  if (/\b(the|what|project|sleep|hey)\b/.test(t)) return 'en';
  return undefined;
}
