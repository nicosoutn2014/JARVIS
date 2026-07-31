/**
 * Plays int16le mono PCM from TTS events (Kokoro default 24 kHz).
 * Queues sentence chunks so playback of N covers synthesis of N+1 (ADR 0006).
 */

export interface PcmPlayer {
  enqueue: (base64: string, sampleRate: number) => void;
  reset: () => void;
  stop: () => void;
}

export function createPcmPlayer(): PcmPlayer {
  let ctx: AudioContext | undefined;
  let nextTime = 0;
  const pending: ArrayBuffer[] = [];
  let sampleRate = 24_000;
  let pumping = false;

  const ensureCtx = (): AudioContext => {
    ctx ??= new AudioContext({ sampleRate });
    return ctx;
  };

  const pump = async (): Promise<void> => {
    if (pumping) return;
    pumping = true;
    try {
      const audio = ensureCtx();
      if (audio.state === 'suspended') await audio.resume();
      while (pending.length > 0) {
        const buf = pending.shift()!;
        const int16 = new Int16Array(buf);
        const f32 = new Float32Array(int16.length);
        for (let i = 0; i < int16.length; i++) {
          f32[i] = (int16[i] ?? 0) / 32768;
        }
        const audioBuf = audio.createBuffer(1, f32.length, sampleRate);
        audioBuf.copyToChannel(f32, 0);
        const src = audio.createBufferSource();
        src.buffer = audioBuf;
        src.connect(audio.destination);
        const startAt = Math.max(audio.currentTime + 0.02, nextTime);
        src.start(startAt);
        nextTime = startAt + audioBuf.duration;
      }
    } finally {
      pumping = false;
      if (pending.length > 0) void pump();
    }
  };

  return {
    enqueue(base64, rate) {
      sampleRate = rate;
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      // Copy to aligned buffer for Int16Array.
      const aligned = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(aligned).set(bytes);
      pending.push(aligned);
      void pump();
    },
    reset() {
      pending.length = 0;
      nextTime = 0;
    },
    stop() {
      pending.length = 0;
      nextTime = 0;
      void ctx?.close();
      ctx = undefined;
    },
  };
}
