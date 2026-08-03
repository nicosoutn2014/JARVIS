import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TtsHealth, TtsProfile } from '@jarvis/contracts';
import type { AudioChunk, SpeakOptions, TTSProvider } from './provider.js';

/**
 * macOS `say` fallback. Emits **int16le mono PCM** at the profile sample rate
 * (not raw AIFF — the desktop player expects PCM).
 */
export class SystemTtsProvider implements TTSProvider {
  readonly id = 'system';

  async health(profile: TtsProfile): Promise<TtsHealth> {
    const checkedAt = new Date().toISOString();
    const started = Date.now();
    try {
      await whichSay();
      return {
        ok: true,
        provider: 'system',
        voice: profile.voice,
        latencyMs: Date.now() - started,
        checkedAt,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        provider: 'system',
        voice: profile.voice,
        error: err instanceof Error ? err.message : 'say_unavailable',
        checkedAt,
      };
    }
  }

  voices(): Promise<string[]> {
    return Promise.resolve(['Samantha', 'Alex', 'Daniel']);
  }

  async *speak(
    text: string,
    profile: TtsProfile,
    options: SpeakOptions,
  ): AsyncIterable<AudioChunk> {
    if (options.signal.aborted) return;
    await whichSay();
    const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-tts-'));
    const out = path.join(dir, 'out.wav');
    const voice = options.voice ?? profile.voice;
    const rate = profile.sampleRate || 24_000;
    try {
      await runSay(text, voice, out, rate, options.signal);
      if (options.signal.aborted) return;
      const file = new Uint8Array(await readFile(out));
      const pcm = extractWavPcm16(file);
      if (pcm.byteLength > 0) yield { bytes: pcm, seq: 0 };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/** Pull int16le PCM payload from a simple WAVE file. */
export function extractWavPcm16(file: Uint8Array): Uint8Array {
  if (file.byteLength < 44) return new Uint8Array(0);
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (view.getUint32(0, false) !== 0x52494646 /* RIFF */) return new Uint8Array(0);
  let offset = 12;
  while (offset + 8 <= file.byteLength) {
    const id =
      String.fromCharCode(file[offset]!, file[offset + 1]!, file[offset + 2]!, file[offset + 3]!);
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    if (id === 'data') {
      return file.subarray(dataStart, Math.min(dataStart + size, file.byteLength));
    }
    offset = dataStart + size + (size % 2);
  }
  // Fallback: classic 44-byte PCM header.
  return file.subarray(44);
}

function whichSay(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('which', ['say'], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error('macOS `say` not found'));
    });
  });
}

function runSay(
  text: string,
  voice: string,
  outFile: string,
  sampleRate: number,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'say',
      ['-v', voice, '-o', outFile, '--data-format=LEI16@' + String(sampleRate), text],
      { stdio: 'ignore' },
    );
    const onAbort = (): void => {
      child.kill('SIGTERM');
      reject(new Error('cancelled'));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    child.on('error', (err) => {
      signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      signal.removeEventListener('abort', onAbort);
      if (code === 0) resolve();
      else reject(new Error(`say exited ${String(code)}`));
    });
  });
}
