import { access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { VoiceProviderHealth } from '@jarvis/contracts';
import type { PcmFrame, WakeDetection, WakeWordProvider } from './providers.js';

export interface SherpaOnnxWakeOptions {
  /** Directory with sherpa-onnx KWS model files. */
  modelDir?: string;
  /** Keywords file (BPE token lines). Defaults to `jarvis_keywords.txt` or `keywords.txt`. */
  keywordsFile?: string;
  /** Prefer int8 ONNX weights when present (default true). */
  preferInt8?: boolean;
  /** Minimum ms between successive wake events. */
  cooldownMs?: number;
}

type KeywordSpotter = {
  createStream: () => KeywordStream;
  isReady: (stream: KeywordStream) => boolean;
  decode: (stream: KeywordStream) => void;
  getResult: (stream: KeywordStream) => { keyword?: string };
  reset?: (stream: KeywordStream) => void;
};

type KeywordStream = {
  acceptWaveform: (args: { sampleRate: number; samples: Float32Array }) => void;
};

type SherpaModule = {
  KeywordSpotter: new (config: Record<string, unknown>) => KeywordSpotter;
};

/**
 * sherpa-onnx keyword spotting ("Hey Jarvis") via `sherpa-onnx-node`.
 * Falls back to unhealthy when the native module or model files are missing —
 * `createDefaultVoiceStack` then keeps the injectable mock.
 */
export class SherpaOnnxWakeWordProvider implements WakeWordProvider {
  readonly id = 'sherpa-onnx-kws';
  private readonly modelDir: string;
  private readonly keywordsFileHint: string;
  private readonly preferInt8: boolean;
  private readonly cooldownMs: number;
  private listeners = new Set<(ev: WakeDetection) => void>();
  private running = false;
  private startedAt = 0;
  private lastFireAt = 0;
  private spotter: KeywordSpotter | undefined;
  private stream: KeywordStream | undefined;
  private loadError: string | undefined;

  constructor(options: SherpaOnnxWakeOptions = {}) {
    this.modelDir =
      options.modelDir ??
      process.env['JARVIS_WAKE_MODEL_DIR'] ??
      process.env['JARVIS_VOICE_MODELS'] ??
      '';
    this.keywordsFileHint =
      options.keywordsFile ?? process.env['JARVIS_WAKE_KEYWORDS_FILE'] ?? '';
    this.preferInt8 = options.preferInt8 !== false;
    this.cooldownMs = options.cooldownMs ?? 1_500;
  }

  async health(): Promise<VoiceProviderHealth> {
    const checked = Date.now();
    if (this.modelDir.trim() === '') {
      return {
        ok: false,
        provider: this.id,
        detail: 'JARVIS_WAKE_MODEL_DIR unset — using mock wake until models are installed',
        latencyMs: 0,
      };
    }
    try {
      await this.ensureLoaded();
      return {
        ok: true,
        provider: this.id,
        detail: this.modelDir,
        latencyMs: Date.now() - checked,
      };
    } catch (err: unknown) {
      this.loadError = err instanceof Error ? err.message : 'sherpa_unavailable';
      return {
        ok: false,
        provider: this.id,
        detail: this.loadError,
        latencyMs: Date.now() - checked,
      };
    }
  }

  async start(): Promise<void> {
    const h = await this.health();
    if (!h.ok) throw new Error(h.detail ?? 'sherpa_unavailable');
    await this.ensureLoaded();
    this.stream = this.spotter!.createStream();
    this.running = true;
    this.startedAt = Date.now();
  }

  stop(): Promise<void> {
    this.running = false;
    this.stream = undefined;
    return Promise.resolve();
  }

  pushPcm(frame: PcmFrame): void {
    if (!this.running || !this.spotter || !this.stream) return;
    if (frame.samples.length === 0) return;

    const samples = int16ToFloat32(frame.samples);
    this.stream.acceptWaveform({ sampleRate: frame.sampleRate, samples });

    while (this.spotter.isReady(this.stream)) {
      this.spotter.decode(this.stream);
      const keyword = (this.spotter.getResult(this.stream).keyword ?? '').trim();
      if (keyword === '') continue;

      const now = Date.now();
      if (now - this.lastFireAt < this.cooldownMs) {
        this.spotter.reset?.(this.stream);
        continue;
      }
      this.lastFireAt = now;
      const ev: WakeDetection = {
        keyword: normalizeKeyword(keyword),
        confidence: 1,
        latencyMs: Math.max(0, now - this.startedAt),
      };
      for (const cb of this.listeners) cb(ev);
      this.spotter.reset?.(this.stream);
    }
  }

  onDetection(cb: (ev: WakeDetection) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  /** Dev inject — same surface as mock so Simulate still works when sherpa is active. */
  inject(keyword = 'hey jarvis'): void {
    if (!this.running) return;
    const ev: WakeDetection = {
      keyword,
      confidence: 1,
      latencyMs: Math.max(0, Date.now() - this.startedAt),
    };
    for (const cb of this.listeners) cb(ev);
  }

  private async ensureLoaded(): Promise<void> {
    if (this.spotter) return;
    const dir = this.modelDir.trim();
    const keywordsFile = await resolveKeywordsFile(dir, this.keywordsFileHint);
    const transducer = await resolveTransducer(dir, this.preferInt8);
    const tokens = path.join(dir, 'tokens.txt');
    await access(tokens);

    const sherpa = loadSherpaModule();
    this.spotter = new sherpa.KeywordSpotter({
      featConfig: { sampleRate: 16_000, featureDim: 80 },
      modelConfig: {
        transducer,
        tokens,
        numThreads: 1,
        provider: 'cpu',
        debug: 0,
      },
      keywordsFile,
      // Slightly easier trigger than sherpa defaults — English gigaspeech KWS
      // often misses a soft "Hey Jarvis" at score 1.0 / threshold 0.25.
      keywordsScore: 2.0,
      keywordsThreshold: 0.15,
    });
  }
}

function loadSherpaModule(): SherpaModule {
  try {
    const require = createRequire(import.meta.url);
    return require('sherpa-onnx-node') as SherpaModule;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `sherpa-onnx-node unavailable (${message}). Run: pnpm --filter @jarvis/audio add sherpa-onnx-node`,
    );
  }
}

async function resolveKeywordsFile(dir: string, hint: string): Promise<string> {
  const candidates = [
    hint,
    path.join(dir, 'jarvis_keywords.txt'),
    path.join(dir, 'keywords.txt'),
    path.join(dir, 'test_wavs', 'test_keywords.txt'),
  ].filter((p) => p.trim() !== '');
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error(
    `No keywords file in ${dir}. Run ./scripts/setup-voice.sh to generate jarvis_keywords.txt`,
  );
}

async function resolveTransducer(
  dir: string,
  preferInt8: boolean,
): Promise<{ encoder: string; decoder: string; joiner: string }> {
  const int8 = {
    encoder: path.join(dir, 'encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx'),
    decoder: path.join(dir, 'decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx'),
    joiner: path.join(dir, 'joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx'),
  };
  const fp32 = {
    encoder: path.join(dir, 'encoder-epoch-12-avg-2-chunk-16-left-64.onnx'),
    decoder: path.join(dir, 'decoder-epoch-12-avg-2-chunk-16-left-64.onnx'),
    joiner: path.join(dir, 'joiner-epoch-12-avg-2-chunk-16-left-64.onnx'),
  };
  const order = preferInt8 ? [int8, fp32] : [fp32, int8];
  for (const candidate of order) {
    try {
      await access(candidate.encoder);
      await access(candidate.decoder);
      await access(candidate.joiner);
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error(`Missing KWS ONNX encoder/decoder/joiner under ${dir}`);
}

function int16ToFloat32(pcm: Int16Array): Float32Array {
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    out[i] = (pcm[i] ?? 0) / 32768;
  }
  return out;
}

function normalizeKeyword(raw: string): string {
  return raw.replace(/▁/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase() || 'hey jarvis';
}
