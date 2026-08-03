import { spawn } from 'node:child_process';
import { access, constants, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { VoiceLanguage, VoiceProviderHealth } from '@jarvis/contracts';
import { detectLanguageHeuristic } from './mock-stt.js';
import type { SpeechToTextProvider, TranscriptResult } from './providers.js';

export interface WhisperCppOptions {
  /** Path to whisper.cpp `whisper-cli` (or `main`) binary. */
  binaryPath?: string;
  /** Path to a ggml/gguf Whisper model. */
  modelPath?: string;
  /** Soft timeout for a single transcription. */
  timeoutMs?: number;
}

/**
 * Adapter around the whisper.cpp CLI. Audio is written to a temp WAV only for
 * the duration of the call and deleted afterwards — never kept as a recording.
 * When binary/model are missing, `health()` reports ok:false so the pipeline
 * can fall back to the mock STT.
 */
export class WhisperCppSpeechToTextProvider implements SpeechToTextProvider {
  readonly id = 'whisper-cpp';
  private readonly binaryPath: string;
  private readonly modelPath: string;
  private readonly timeoutMs: number;

  constructor(options: WhisperCppOptions = {}) {
    this.binaryPath = options.binaryPath ?? process.env['JARVIS_WHISPER_BIN'] ?? 'whisper-cli';
    this.modelPath = options.modelPath ?? process.env['JARVIS_WHISPER_MODEL'] ?? '';
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  async health(): Promise<VoiceProviderHealth> {
    const checked = Date.now();
    if (this.modelPath.trim() === '') {
      return {
        ok: false,
        provider: this.id,
        detail: 'JARVIS_WHISPER_MODEL unset',
        latencyMs: 0,
      };
    }
    try {
      await which(this.binaryPath);
      return {
        ok: true,
        provider: this.id,
        detail: this.modelPath,
        latencyMs: Date.now() - checked,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        provider: this.id,
        detail: err instanceof Error ? err.message : 'binary_missing',
        latencyMs: Date.now() - checked,
      };
    }
  }

  async transcribe(
    pcm: Int16Array,
    sampleRate: number,
    signal: AbortSignal,
  ): Promise<TranscriptResult> {
    if (signal.aborted) throw new Error('cancelled');
    const h = await this.health();
    if (!h.ok) throw new Error(h.detail ?? 'whisper_unavailable');

    const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-stt-'));
    const wavPath = path.join(dir, 'utterance.wav');
    const started = Date.now();
    try {
      await writeFile(wavPath, encodeWavPcm16(pcm, sampleRate));
      const text = await runWhisper(
        this.binaryPath,
        this.modelPath,
        wavPath,
        this.timeoutMs,
        signal,
      );
      const language = detectLanguageHeuristic(text) ?? 'unknown';
      return { text, language, latencyMs: Date.now() - started };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

async function which(bin: string): Promise<void> {
  if (path.isAbsolute(bin) || bin.includes('/') || bin.includes('\\')) {
    try {
      await access(bin, constants.X_OK);
      return;
    } catch {
      throw new Error(`${bin} is not an executable file`);
    }
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn('which', [bin], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${bin} not found on PATH`));
    });
  });
}

function runWhisper(
  binary: string,
  model: string,
  wavPath: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const args = ['-m', model, '-f', wavPath, '-nt', '-np'];
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('whisper_timeout'));
    }, timeoutMs);
    const onAbort = (): void => {
      child.kill('SIGTERM');
      reject(new Error('cancelled'));
    };
    if (signal.aborted) {
      clearTimeout(timer);
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (code !== 0) {
        reject(new Error(stderr.trim() || `whisper exited ${String(code)}`));
        return;
      }
      const text = stdout
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l !== '' && !l.startsWith('['))
        .join(' ')
        .trim();
      resolve(text || '(empty)');
    });
  });
}

/** Minimal WAV writer so whisper.cpp can consume int16 mono PCM. */
export function encodeWavPcm16(pcm: Int16Array, sampleRate: number): Buffer {
  const dataSize = pcm.byteLength;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).copy(buffer, 44);
  return buffer;
}

export type { VoiceLanguage };
