import type { PcmPlayer } from './pcmPlayer.js';

const CORE_BASE = 'http://127.0.0.1:4820';

/**
 * Speak via POST /v1/tts/speak (NDJSON) into the local PCM player.
 * Core keeps those events off the TTS bus (`broadcast: false`) so a mic-on
 * WebSocket does not play the same PCM a second time. Also used when the
 * voice socket is down (mic off) for system cues.
 */
export async function speakViaHttp(
  text: string,
  player: PcmPlayer,
  options?: {
    signal?: AbortSignal;
    onStarted?: () => void;
    onCompleted?: () => void;
  },
): Promise<void> {
  const trimmed = text.trim();
  if (trimmed === '') return;

  const res = await fetch(`${CORE_BASE}/v1/tts/speak`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: trimmed }),
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (!res.ok || !res.body) {
    throw new Error('Speak failed');
  }

  player.reset();
  let sampleRate = 24_000;
  let started = false;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim() === '') continue;
        let ev: { type?: string; base64?: string; sampleRate?: number; message?: string };
        try {
          ev = JSON.parse(line) as typeof ev;
        } catch {
          continue;
        }
        if (ev.type === 'tts.started' && typeof ev.sampleRate === 'number') {
          sampleRate = ev.sampleRate;
          if (!started) {
            started = true;
            options?.onStarted?.();
          }
        } else if (ev.type === 'tts.pcm' && typeof ev.base64 === 'string') {
          if (!started) {
            started = true;
            options?.onStarted?.();
          }
          player.enqueue(ev.base64, sampleRate);
        } else if (ev.type === 'tts.error') {
          throw new Error(ev.message ?? 'TTS error');
        }
      }
    }
  } catch (err: unknown) {
    if (
      options?.signal?.aborted ||
      (err instanceof DOMException && err.name === 'AbortError') ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      player.stop();
    }
    throw err;
  } finally {
    options?.onCompleted?.();
  }
}
