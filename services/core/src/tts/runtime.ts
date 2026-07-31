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
  KokoroProvider,
  MockTtsProvider,
  speakRedactedBySentence,
  spokenLead,
  SystemTtsProvider,
  assertLoopbackBaseUrl,
  type TTSProvider,
} from '@jarvis/tts';

const FALLBACK_VOICES = [
  'bm_fable(1)+bm_lewis(1)',
  'bm_fable',
  'bm_lewis',
  'af_bella',
  'af_nicole',
  'am_adam',
  'am_michael',
] as const;

export type TtsEventListener = (event: JarvisEvent) => void;

export interface TtsRuntime {
  getConfig(): Promise<TtsConfig>;
  setConfig(patch: Partial<TtsConfig>): Promise<TtsConfig>;
  health(): Promise<TtsHealth>;
  voices(): Promise<string[]>;
  /** Active profile after applying saved config. */
  profile(): Promise<TtsProfile>;
  providerId(): Promise<TtsProviderId>;
  speak(
    request: TtsSpeakRequest,
    options?: { signal?: AbortSignal; leadOnly?: boolean },
  ): AsyncIterable<JarvisEvent>;
  stop(): void;
  recentTelemetry(limit?: number): Promise<TtsTelemetryEntry[]>;
  subscribe(listener: TtsEventListener): () => void;
}

export interface CreateTtsRuntimeOptions {
  /** Force mock provider (tests / CI). */
  forceMock?: boolean;
  /** Override data dir (tests). */
  dataDir?: string;
}

export async function createTtsRuntime(options: CreateTtsRuntimeOptions = {}): Promise<TtsRuntime> {
  const dataDir = options.dataDir ?? path.join(jarvisDataDir(), 'tts');
  await mkdir(dataDir, { recursive: true });
  const configPath = path.join(dataDir, 'config.json');
  const telemetryPath = path.join(dataDir, 'telemetry.jsonl');

  let config = await loadConfig(configPath);
  let speakAbort: AbortController | undefined;
  const listeners = new Set<TtsEventListener>();

  const emit = (event: JarvisEvent): void => {
    for (const l of listeners) l(event);
  };

  const resolveProvider = (id: TtsProviderId): TTSProvider => {
    if (options.forceMock || id === 'mock' || process.env['JARVIS_TTS'] === 'mock') {
      return new MockTtsProvider();
    }
    if (id === 'system' || process.env['JARVIS_TTS'] === 'system') {
      return new SystemTtsProvider();
    }
    return new KokoroProvider();
  };

  const buildProfile = (): TtsProfile => {
    const base = getTtsProfile(
      config.provider === 'system'
        ? 'system'
        : config.provider === 'mock'
          ? 'mock'
          : 'jarvis-kokoro',
      DEFAULT_TTS_PROFILES,
    );
    return {
      ...base,
      provider: config.provider,
      voice: config.voice,
      speed: config.speed,
      baseUrl: config.baseUrl,
    };
  };

  const runtime: TtsRuntime = {
    getConfig() {
      return Promise.resolve(config);
    },

    async setConfig(patch) {
      if (patch.baseUrl !== undefined) {
        assertLoopbackBaseUrl(patch.baseUrl);
      }
      const next = TtsConfigSchema.parse({
        ...config,
        ...patch,
        updatedAt: new Date().toISOString(),
      });
      assertLoopbackBaseUrl(next.baseUrl);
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
      return Promise.resolve(config.provider);
    },

    async *speak(request, speakOptions = {}) {
      const parsed = TtsSpeakRequestSchema.parse(request);
      speakAbort?.abort();
      speakAbort = new AbortController();
      const outer = speakOptions.signal;
      if (outer) {
        if (outer.aborted) speakAbort.abort();
        else
          outer.addEventListener('abort', () => speakAbort?.abort(), {
            once: true,
          });
      }
      const signal = speakAbort.signal;

      const profile = buildProfile();
      const active: TtsProfile = {
        ...profile,
        ...(parsed.voice !== undefined ? { voice: parsed.voice } : {}),
        ...(parsed.speed !== undefined ? { speed: parsed.speed } : {}),
      };

      let provider = resolveProvider(active.provider);
      let health = await provider.health(active);
      if (!health.ok && active.provider === 'kokoro' && !options.forceMock) {
        // Fall back without leaving the machine.
        provider = new SystemTtsProvider();
        active.provider = 'system';
        health = await provider.health(active);
        if (!health.ok) {
          provider = new MockTtsProvider();
          active.provider = 'mock';
        }
      }

      const text = speakOptions.leadOnly ? spokenLead(parsed.text) : parsed.text;
      if (text.trim() === '') return;

      const started = Date.now();
      let sentenceCount = 0;
      let redacted = false;
      let seq = 0;

      try {
        for await (const ev of speakRedactedBySentence(provider, text, active, { signal })) {
          if (ev.type === 'sentence.start') {
            sentenceCount = ev.sentenceCount;
            redacted = ev.redacted;
            if (ev.sentenceIndex === 0) {
              const startedEv: JarvisEvent = {
                type: 'tts.started',
                voice: active.voice,
                provider: active.provider,
                sampleRate: active.sampleRate,
                sentenceCount: ev.sentenceCount,
              };
              emit(startedEv);
              yield startedEv;
            }
          } else if (ev.type === 'sentence.pcm' && ev.chunk) {
            const pcmEv: JarvisEvent = {
              type: 'tts.pcm',
              seq,
              sentenceIndex: ev.sentenceIndex,
              base64: Buffer.from(ev.chunk.bytes).toString('base64'),
            };
            seq += 1;
            emit(pcmEv);
            yield pcmEv;
          } else if (ev.type === 'done') {
            redacted = ev.redacted;
            sentenceCount = ev.sentenceCount;
          }
        }

        const completed: JarvisEvent = {
          type: 'tts.completed',
          latencyMs: Date.now() - started,
          sentences: sentenceCount,
          redacted,
        };
        emit(completed);
        yield completed;
        await appendTelemetry(telemetryPath, {
          at: new Date().toISOString(),
          ok: true,
          provider: active.provider,
          voice: active.voice,
          latencyMs: Date.now() - started,
          sentences: sentenceCount,
          redacted,
        });
      } catch (err: unknown) {
        if (signal.aborted) return;
        const message = err instanceof Error ? err.message : 'tts_failed';
        const errorEv: JarvisEvent = { type: 'tts.error', code: 'speak_failed', message };
        emit(errorEv);
        yield errorEv;
        await appendTelemetry(telemetryPath, {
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
    },

    stop() {
      speakAbort?.abort();
      speakAbort = undefined;
    },

    async recentTelemetry(limit = 50) {
      try {
        const raw = await readFile(telemetryPath, 'utf8');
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

async function loadConfig(configPath: string): Promise<TtsConfig> {
  try {
    const raw = await readFile(configPath, 'utf8');
    const parsed = TtsConfigSchema.parse(JSON.parse(raw) as unknown);
    assertLoopbackBaseUrl(parsed.baseUrl);
    return parsed;
  } catch {
    return TtsConfigSchema.parse({});
  }
}

async function appendTelemetry(filePath: string, entry: TtsTelemetryEntry): Promise<void> {
  const line = `${JSON.stringify(TtsTelemetryEntrySchema.parse(entry))}\n`;
  await appendFile(filePath, line, 'utf8');
}
