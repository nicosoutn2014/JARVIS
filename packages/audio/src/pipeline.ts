import type { VoiceLanguage, VoiceState, VoiceTiming, VoiceUtterance } from '@jarvis/contracts';
import type { SpeechToTextProvider, VadProvider, WakeWordProvider } from './providers.js';
import type { PcmFrame } from './providers.js';

export interface VoicePipelineOptions {
  wake: WakeWordProvider;
  vad: VadProvider;
  stt: SpeechToTextProvider;
  /** Follow-up window without repeating the wake phrase (ms). */
  followUpMs?: number;
  /** Phrases that force return to sleeping (any language). */
  sleepPhrases?: readonly string[];
  onState?: (state: VoiceState, detail?: string) => void;
  onWake?: (ev: { keyword: string; confidence: number; latencyMs: number }) => void;
  onUtterance?: (utterance: VoiceUtterance) => void | Promise<void>;
  onError?: (code: string, message: string) => void;
  /**
   * Optional hook after transcript, before follow-up. Used by the core to run
   * chat + TTS. Must resolve when speaking is done (or immediately if none).
   */
  onThinkAndSpeak?: (utterance: VoiceUtterance) => Promise<{ speakMs?: number; thinkMs?: number }>;
}

const DEFAULT_SLEEP = [
  'go to sleep',
  'sleep',
  'jarvis sleep',
  'dormí',
  'dormir',
  'duerme',
  'a dormir',
  'descansa',
];

/**
 * Owns the sleeping → listening → … → follow_up state machine.
 * Wake-word PCM is processed while sleeping; Whisper only after VAD closes
 * an utterance. Raw frames are never written to disk by this class.
 */
export class VoicePipeline {
  private readonly wake: WakeWordProvider;
  private readonly vad: VadProvider;
  private readonly stt: SpeechToTextProvider;
  private readonly followUpMs: number;
  private readonly sleepPhrases: readonly string[];
  private readonly onState: ((state: VoiceState, detail?: string) => void) | undefined;
  private readonly onWake:
    ((ev: { keyword: string; confidence: number; latencyMs: number }) => void) | undefined;
  private readonly onUtterance: ((utterance: VoiceUtterance) => void | Promise<void>) | undefined;
  private readonly onError: ((code: string, message: string) => void) | undefined;
  private readonly onThinkAndSpeak:
    ((utterance: VoiceUtterance) => Promise<{ speakMs?: number; thinkMs?: number }>) | undefined;

  private state: VoiceState = 'sleeping';
  private enabled = false;
  private micStreaming = false;
  private followUpUntil: number | undefined;
  private followUpTimer: ReturnType<typeof setTimeout> | undefined;
  private unsubWake: (() => void) | undefined;
  private abort: AbortController | undefined;
  private wakeAt = 0;
  private lastError: string | undefined;
  private lastUtterance: VoiceUtterance | undefined;
  private timings: VoiceTiming = {};
  private inFollowUp = false;

  constructor(options: VoicePipelineOptions) {
    this.wake = options.wake;
    this.vad = options.vad;
    this.stt = options.stt;
    this.followUpMs = options.followUpMs ?? 20_000;
    this.sleepPhrases = options.sleepPhrases ?? DEFAULT_SLEEP;
    this.onState = options.onState;
    this.onWake = options.onWake;
    this.onUtterance = options.onUtterance;
    this.onError = options.onError;
    this.onThinkAndSpeak = options.onThinkAndSpeak;
  }

  getStatus(): {
    state: VoiceState;
    enabled: boolean;
    micStreaming: boolean;
    followUpUntil?: string;
    lastError?: string;
    lastUtterance?: VoiceUtterance;
  } {
    return {
      state: this.state,
      enabled: this.enabled,
      micStreaming: this.micStreaming,
      ...(this.followUpUntil !== undefined
        ? { followUpUntil: new Date(this.followUpUntil).toISOString() }
        : {}),
      ...(this.lastError !== undefined ? { lastError: this.lastError } : {}),
      ...(this.lastUtterance !== undefined ? { lastUtterance: this.lastUtterance } : {}),
    };
  }

  async start(): Promise<void> {
    if (this.enabled) return;
    this.enabled = true;
    this.unsubWake = this.wake.onDetection((ev) => {
      this.handleWake(ev);
    });
    await this.wake.start();
    this.setState('sleeping');
  }

  async stop(): Promise<void> {
    this.enabled = false;
    this.clearFollowUp();
    this.abort?.abort();
    this.abort = undefined;
    this.unsubWake?.();
    this.unsubWake = undefined;
    this.vad.reset();
    await this.wake.stop();
    this.micStreaming = false;
    this.setState('sleeping');
  }

  setMicStreaming(streaming: boolean): void {
    this.micStreaming = streaming;
  }

  /** Recovery path when the client reports a device change. */
  onDeviceChanged(): void {
    this.vad.reset();
    if (this.state === 'listening' || this.state === 'transcribing') {
      this.abort?.abort();
      this.enterFollowUpOrSleep('device_changed');
    }
  }

  pushPcm(frame: PcmFrame): void {
    if (!this.enabled) return;
    this.micStreaming = true;

    if (this.state === 'sleeping') {
      this.wake.pushPcm(frame);
      return;
    }

    if (this.state === 'follow_up_window') {
      this.wake.pushPcm(frame); // still allow re-wake
      const ev = this.vad.pushPcm(frame);
      if (ev.type === 'speech_start') {
        this.clearFollowUpTimerOnly();
        this.inFollowUp = true;
        this.wakeAt = Date.now();
        this.timings = {};
        this.setState('listening');
      }
      return;
    }

    if (this.state === 'listening') {
      const ev = this.vad.pushPcm(frame);
      if (ev.type === 'speech_end') {
        void this.handleUtterance(ev.pcm, ev.sampleRate);
      }
      return;
    }

    // awakening / transcribing / thinking / speaking / error: still feed wake
    // so a fresh "Hey Jarvis" can recover, but do not open VAD.
    if (this.state === 'awakening' || this.state === 'error') {
      this.wake.pushPcm(frame);
    }
  }

  /** Force return to sleeping (follow-up timeout / UI sleep button). */
  sleepNow(reason = 'manual_sleep'): void {
    this.goToSleep(reason);
  }

  injectWake(keyword = 'hey jarvis'): void {
    this.wake.inject?.(keyword);
  }

  private handleWake(ev: { keyword: string; confidence: number; latencyMs: number }): void {
    if (!this.enabled) return;
    if (this.state !== 'sleeping' && this.state !== 'follow_up_window' && this.state !== 'error') {
      return;
    }
    this.clearFollowUp();
    this.inFollowUp = false;
    this.wakeAt = Date.now();
    this.timings = { wakeMs: ev.latencyMs };
    this.onWake?.(ev);
    this.setState('awakening', ev.keyword);
    this.vad.reset();
    this.setState('listening');
  }

  private async handleUtterance(pcm: Int16Array, sampleRate: number): Promise<void> {
    if (!this.enabled) return;
    this.abort?.abort();
    this.abort = new AbortController();
    const signal = this.abort.signal;
    const vadMs = Math.max(0, Date.now() - this.wakeAt);
    this.timings = { ...this.timings, vadMs };
    this.setState('transcribing');

    try {
      const result = await this.stt.transcribe(pcm, sampleRate, signal);
      if (signal.aborted) return;
      this.timings = { ...this.timings, sttMs: result.latencyMs };

      const text = result.text.trim();
      if (text === '' || text === '(empty)') {
        this.enterFollowUpOrSleep('empty_transcript');
        return;
      }

      if (isSleepCommand(text, this.sleepPhrases)) {
        this.lastUtterance = {
          text,
          language: result.language,
          followUp: this.inFollowUp,
          timings: { ...this.timings, totalMs: Date.now() - this.wakeAt },
        };
        await this.onUtterance?.(this.lastUtterance);
        this.goToSleep('sleep_command');
        return;
      }

      const utterance: VoiceUtterance = {
        text,
        language: result.language,
        followUp: this.inFollowUp,
        timings: { ...this.timings },
      };
      this.lastUtterance = utterance;
      await this.onUtterance?.(utterance);

      this.setState('thinking');
      const thinkStart = Date.now();
      let speakMs: number | undefined;
      let thinkMs: number | undefined;
      if (this.onThinkAndSpeak) {
        const out = await this.onThinkAndSpeak(utterance);
        speakMs = out.speakMs;
        thinkMs = out.thinkMs ?? Date.now() - thinkStart;
      } else {
        thinkMs = Date.now() - thinkStart;
      }
      if (signal.aborted) return;

      this.timings = {
        ...this.timings,
        thinkMs,
        ...(speakMs !== undefined ? { speakMs } : {}),
        totalMs: Date.now() - this.wakeAt,
      };
      this.lastUtterance = { ...utterance, timings: { ...this.timings } };
      this.enterFollowUpOrSleep('answered');
    } catch (err: unknown) {
      if (signal.aborted) return;
      const message = err instanceof Error ? err.message : 'stt_failed';
      this.lastError = message;
      this.onError?.('stt_failed', message);
      this.setState('error', message);
      this.enterFollowUpOrSleep('error');
    }
  }

  private enterFollowUpOrSleep(reason: string): void {
    this.vad.reset();
    this.inFollowUp = false;
    this.followUpUntil = Date.now() + this.followUpMs;
    this.setState('follow_up_window', reason);
    this.clearFollowUpTimerOnly();
    this.followUpTimer = setTimeout(() => {
      if (this.state === 'follow_up_window') this.goToSleep('follow_up_timeout');
    }, this.followUpMs);
  }

  private goToSleep(reason: string): void {
    this.clearFollowUp();
    this.vad.reset();
    this.inFollowUp = false;
    this.setState('sleeping', reason);
  }

  private clearFollowUp(): void {
    this.clearFollowUpTimerOnly();
    this.followUpUntil = undefined;
  }

  private clearFollowUpTimerOnly(): void {
    if (this.followUpTimer !== undefined) {
      clearTimeout(this.followUpTimer);
      this.followUpTimer = undefined;
    }
  }

  private setState(state: VoiceState, detail?: string): void {
    this.state = state;
    if (state === 'speaking') {
      // reserved for core when TTS starts; pipeline may jump thinking→follow_up
    }
    this.onState?.(state, detail);
  }

  /** Core calls this around TTS playback so the UI can show speaking. */
  markSpeaking(active: boolean): void {
    if (active) this.setState('speaking');
    else if (this.state === 'speaking') this.setState('follow_up_window', 'speak_done');
  }
}

export function isSleepCommand(text: string, phrases: readonly string[] = DEFAULT_SLEEP): boolean {
  const normalized = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return phrases.some((p) => normalized === p || normalized.includes(p));
}

export function languageInstruction(language: VoiceLanguage): string {
  if (language === 'es') return 'Respond in Spanish.';
  if (language === 'en') return 'Respond in English.';
  return '';
}
