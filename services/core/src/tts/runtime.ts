import { mkdir, appendFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  TtsConfigSchema,
  TtsSpeakRequestSchema,
  TtsTelemetryEntrySchema,
  type JarvisEvent,
  type TtsConfig,
  type TtsHealth,
  type TtsProfile,
  type TtsProviderId,
  type TtsSpeakRequest,
  type TtsTelemetryEntry,
} from '@jarvis/contracts';
import { jarvisDataDir } from '@jarvis/brain-index';
import {
  DEFAULT_TTS_PROFILES,
  getTtsProfile,
  MockTtsProvider,
  speakRedactedBySentence,
  spokenLead,
  textForSpeech,
  SystemTtsProvider,
  assertLoopbackBaseUrl,
  createTtsProvider,
  resolveTtsProviderId,
  type TTSProvider,
} from '@jarvis/tts';
import { KOKORO_VOICE_ES, resolveKokoroSpeakVoice } from './voice.js';

const FALLBACK_VOICES = [
  'bm_fable(1)+bm_lewis(1)',
  'bm_fable',
  'bm_lewis',
  KOKORO_VOICE_ES,
  'em_santa',
  'af_bella',
  'af_nicole',
  'am_adam',
  'am_michael',
] as const;

const FISH_DEFAULT_BASE_URL = 'https://api.fish.audio';

export type TtsSpeakOptions = {
  signal?: AbortSignal;
  forVoice?: boolean;
  leadOnly?: boolean;
  /**
   * When false, PCM/lifecycle events go only to the speak() iterator (e.g. HTTP
   * NDJSON). Default true also publishes on the TTS bus for the voice WebSocket.
   * HTTP + mic-on must use false or the desktop plays the same cue twice.
   */
  broadcast?: boolean;
};

export type TtsEventListener = (event: JarvisEvent) => void;

export interface TtsRuntime {
  getConfig(): Promise<TtsConfig>;
  setConfig(patch: Partial<TtsConfig>): Promise<TtsConfig>;
  health(): Promise<TtsHealth>;
  voices(): Promise<string[]>;
  /** Active profile after applying saved config. */
  profile(): Promise<TtsProfile>;
  providerId(): Promise<TtsProviderId>;
  /**
   * Enqueue an utterance. Speaks run strictly in order; the next job starts
   * when the previous has finished *synthesizing*. Playback may overlap briefly
   * on the desktop player (append without reset when still draining).
   */
  speak(request: TtsSpeakRequest, options?: TtsSpeakOptions): AsyncIterable<JarvisEvent>;
  /** Abort the current utterance and drop the queue (cancel / sleep / shutdown). */
  stop(): void;
  /** Drop queued jobs that have not started; the current utterance keeps playing. */
  clearPending(): void;
  /** No-op kept for voice WS compatibility (`tts.playback.done`). */
  notifyPlaybackDone(): void;
  recentTelemetry(limit?: number): Promise<TtsTelemetryEntry[]>;
  subscribe(listener: TtsEventListener): () => void;
}

type SpeakJob = {
  text: string;
  request: TtsSpeakRequest;
  options: TtsSpeakOptions;
  abort: AbortController;
  bridge: EventBridge;
};

type EventBridge = {
  push: (item: JarvisEvent | 'END') => void;
  iterate: () => AsyncGenerator<JarvisEvent>;
};

function createEventBridge(): EventBridge {
  const q: Array<JarvisEvent | 'END'> = [];
  let wake: (() => void) | undefined;
  return {
    push(item) {
      q.push(item);
      const w = wake;
      wake = undefined;
      w?.();
    },
    async *iterate() {
      for (;;) {
        while (q.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
        const item = q.shift()!;
        if (item === 'END') return;
        yield item;
      }
    },
  };
}

export async function createTtsRuntime(options: CreateTtsRuntimeOptions = {}): Promise<TtsRuntime> {
  const dataDir = options.dataDir ?? path.join(jarvisDataDir(), 'tts');
  await mkdir(dataDir, { recursive: true });
  const configPath = path.join(dataDir, 'config.json');
  const telemetryFile = path.join(dataDir, 'telemetry.jsonl');

  let config = seedConfigFromEnv(await loadConfig(configPath));
  const listeners = new Set<TtsEventListener>();
  const pending: SpeakJob[] = [];
  let currentAbort: AbortController | undefined;
  let draining = false;

  const emit = (event: JarvisEvent): void => {
    for (const l of listeners) l(event);
  };

  const resolveProvider = (id: TtsProviderId): TTSProvider =>
    createTtsProvider({
      id,
      ...(options.forceMock === true ? { forceMock: true as const } : {}),
    });

  const buildProfile = (): TtsProfile => {
    const provider = resolveTtsProviderId(config.provider);
    const base = getTtsProfile(profileIdFor(provider), DEFAULT_TTS_PROFILES);
    return {
      ...base,
      provider,
      voice: config.voice,
      speed: config.speed,
      baseUrl: config.baseUrl,
      ...(provider === 'fish'
        ? {
            model: process.env['JARVIS_FISH_MODEL']?.trim() || base.model,
          }
        : {}),
    };
  };

  const endJob = (job: SpeakJob): void => {
    job.bridge.push('END');
  };

  const runJob = async (job: SpeakJob): Promise<void> => {
    if (job.abort.signal.aborted || job.text.trim() === '') {
      endJob(job);
      return;
    }

    currentAbort = job.abort;
    const signal = job.abort.signal;
    const profile = buildProfile();
    const voice = resolveKokoroSpeakVoice({
      text: job.text,
      provider: profile.provider,
      configuredVoice: profile.voice,
      ...(job.request.voice !== undefined ? { overrideVoice: job.request.voice } : {}),
    });
    let active: TtsProfile = {
      ...profile,
      voice,
      ...(job.request.speed !== undefined ? { speed: job.request.speed } : {}),
    };

    let provider = resolveProvider(active.provider);
    let health = await provider.health(active);
    if (
      !health.ok &&
      (active.provider === 'kokoro' || active.provider === 'fish') &&
      !options.forceMock
    ) {
      if (active.provider === 'fish') {
        provider = createTtsProvider({ id: 'kokoro' });
        active = {
          ...getTtsProfile('jarvis-kokoro'),
          speed: Math.min(Math.max(active.speed, 0.8), 1.4),
        };
        health = await provider.health(active);
      }
      if (!health.ok) {
        provider = new SystemTtsProvider();
        active = {
          ...getTtsProfile('system'),
          speed: Math.min(Math.max(active.speed, 0.8), 1.4),
        };
        health = await provider.health(active);
        if (!health.ok) {
          provider = new MockTtsProvider();
          active = getTtsProfile('mock');
        }
      }
    }

    const started = Date.now();
    let sentenceCount = 0;
    let redacted = false;
    let seq = 0;

    const publish = (ev: JarvisEvent): void => {
      if (job.options.broadcast !== false) {
        emit(ev);
      }
      job.bridge.push(ev);
    };

    try {
      for await (const ev of speakRedactedBySentence(provider, job.text, active, { signal })) {
        if (signal.aborted) break;
        if (ev.type === 'sentence.start') {
          sentenceCount = ev.sentenceCount;
          redacted = ev.redacted;
          if (ev.sentenceIndex === 0) {
            publish({
              type: 'tts.started',
              voice: active.voice,
              provider: active.provider,
              sampleRate: active.sampleRate,
              sentenceCount: ev.sentenceCount,
            });
          }
        } else if (ev.type === 'sentence.pcm' && ev.chunk) {
          publish({
            type: 'tts.pcm',
            seq,
            sentenceIndex: ev.sentenceIndex,
            base64: Buffer.from(ev.chunk.bytes).toString('base64'),
          });
          seq += 1;
        } else if (ev.type === 'done') {
          redacted = ev.redacted;
          sentenceCount = ev.sentenceCount;
        }
      }

      if (!signal.aborted) {
        publish({
          type: 'tts.completed',
          latencyMs: Date.now() - started,
          sentences: sentenceCount,
          redacted,
        });
        await appendTelemetry(telemetryFile, {
          at: new Date().toISOString(),
          ok: true,
          provider: active.provider,
          voice: active.voice,
          latencyMs: Date.now() - started,
          sentences: sentenceCount,
          redacted,
        });
      }
    } catch (err: unknown) {
      if (!signal.aborted) {
        const message = err instanceof Error ? err.message : 'tts_failed';
        publish({ type: 'tts.error', code: 'speak_failed', message });
        await appendTelemetry(telemetryFile, {
          at: new Date().toISOString(),
          ok: false,
          provider: active.provider,
          voice: active.voice,
          latencyMs: Date.now() - started,
          sentences: sentenceCount,
          redacted,
          error: message,
        });
      }
    } finally {
      endJob(job);
      currentAbort = undefined;
    }
  };

  const drain = async (): Promise<void> => {
    if (draining) return;
    draining = true;
    try {
      while (pending.length > 0) {
        const job = pending.shift()!;
        await runJob(job);
      }
    } finally {
      draining = false;
      if (pending.length > 0) void drain();
    }
  };

  const runtime: TtsRuntime = {
    getConfig() {
      return Promise.resolve(config);
    },

    async setConfig(patch) {
      const next = TtsConfigSchema.parse({
        ...config,
        ...patch,
        updatedAt: new Date().toISOString(),
      });
      assertBaseUrlForProvider(next.provider, next.baseUrl);
      config = next;
      await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
      return config;
    },

    async health() {
      const profile = buildProfile();
      const provider = resolveProvider(profile.provider);
      return provider.health(profile);
    },

    async voices() {
      const profile = buildProfile();
      const provider = resolveProvider(profile.provider);
      try {
        if (provider.voices) {
          const listed = await provider.voices(profile);
          if (listed.length > 0) return listed;
        }
      } catch {
        // fall through to defaults
      }
      return [...FALLBACK_VOICES];
    },

    profile() {
      return Promise.resolve(buildProfile());
    },

    providerId() {
      if (options.forceMock) return Promise.resolve('mock' as const);
      return Promise.resolve(resolveTtsProviderId(config.provider));
    },

    async *speak(request, speakOptions = {}) {
      const parsed = TtsSpeakRequestSchema.parse(request);
      const text =
        speakOptions.leadOnly === true
          ? spokenLead(parsed.text)
          : speakOptions.forVoice === true
            ? textForSpeech(parsed.text)
            : parsed.text;
      if (text.trim() === '') return;

      const abort = new AbortController();
      const outer = speakOptions.signal;
      if (outer) {
        if (outer.aborted) abort.abort();
        else
          outer.addEventListener('abort', () => abort.abort(), {
            once: true,
          });
      }

      const bridge = createEventBridge();
      const job: SpeakJob = {
        text,
        request: parsed,
        options: speakOptions,
        abort,
        bridge,
      };
      pending.push(job);
      void drain();

      try {
        for await (const ev of bridge.iterate()) {
          yield ev;
        }
      } finally {
        // Consumer abandoned before the job started — drop it from the queue.
        const idx = pending.indexOf(job);
        if (idx >= 0) {
          pending.splice(idx, 1);
          abort.abort();
          endJob(job);
        }
      }
    },

    stop() {
      for (const job of pending.splice(0)) {
        job.abort.abort();
        endJob(job);
      }
      currentAbort?.abort();
      currentAbort = undefined;
    },

    clearPending() {
      for (const job of pending.splice(0)) {
        job.abort.abort();
        endJob(job);
      }
    },

    notifyPlaybackDone() {
      // Playback gating removed from the synth queue; kept for WS callers.
    },

    async recentTelemetry(limit = 50) {
      try {
        const raw = await readFile(telemetryFile, 'utf8');
        const lines = raw.split('\n').filter((l) => l.trim() !== '');
        const entries: TtsTelemetryEntry[] = [];
        for (const line of lines.slice(-limit)) {
          try {
            entries.push(TtsTelemetryEntrySchema.parse(JSON.parse(line) as unknown));
          } catch {
            // skip corrupt
          }
        }
        return entries;
      } catch {
        return [];
      }
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return runtime;
}

export interface CreateTtsRuntimeOptions {
  /** Force mock provider (tests / CI). */
  forceMock?: boolean;
  /** Override data dir (tests). */
  dataDir?: string;
}

function profileIdFor(provider: TtsProviderId): string {
  if (provider === 'system') return 'system';
  if (provider === 'mock') return 'mock';
  if (provider === 'fish') return 'jarvis-fish';
  return 'jarvis-kokoro';
}

function assertBaseUrlForProvider(provider: TtsProviderId, baseUrl: string): void {
  if (provider === 'kokoro') {
    assertLoopbackBaseUrl(baseUrl);
  }
}

/** Apply `JARVIS_TTS=fish` (+ Fish env) so opt-in cloud wins over saved Kokoro config. */
function seedConfigFromEnv(loaded: TtsConfig): TtsConfig {
  const env = process.env['JARVIS_TTS']?.trim().toLowerCase();
  if (env !== 'fish') return loaded;
  const referenceId = process.env['JARVIS_FISH_REFERENCE_ID']?.trim();
  const baseUrl = process.env['JARVIS_FISH_BASE_URL']?.trim() || FISH_DEFAULT_BASE_URL;
  return TtsConfigSchema.parse({
    ...loaded,
    provider: 'fish',
    baseUrl,
    ...(referenceId !== undefined && referenceId !== '' ? { voice: referenceId } : {}),
  });
}

async function loadConfig(configPath: string): Promise<TtsConfig> {
  try {
    const raw = await readFile(configPath, 'utf8');
    const parsed = TtsConfigSchema.parse(JSON.parse(raw) as unknown);
    assertBaseUrlForProvider(parsed.provider, parsed.baseUrl);
    return parsed;
  } catch {
    return TtsConfigSchema.parse({});
  }
}

async function appendTelemetry(filePath: string, entry: TtsTelemetryEntry): Promise<void> {
  const line = `${JSON.stringify(TtsTelemetryEntrySchema.parse(entry))}\n`;
  await appendFile(filePath, line, 'utf8');
}
