import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TtsHealth, TtsProfile } from '@jarvis/contracts';
import type { AudioChunk, SpeakOptions, TTSProvider } from './provider.js';

/**
 * macOS `say` fallback. Produces an AIFF file then yields its bytes as a single
 * chunk (not PCM — profile.responseFormat stays `wav`/`aiff`-ish for debug).
 * Used only when Kokoro is down; tests should prefer MockTtsProvider.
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
    const out = path.join(dir, 'out.aiff');
    const voice = options.voice ?? profile.voice;
    try {
      await runSay(text, voice, out, options.signal);
      if (options.signal.aborted) return;
      const bytes = new Uint8Array(await readFile(out));
      yield { bytes, seq: 0 };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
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

function runSay(text: string, voice: string, outFile: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('say', ['-v', voice, '-o', outFile, text], { stdio: 'ignore' });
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
