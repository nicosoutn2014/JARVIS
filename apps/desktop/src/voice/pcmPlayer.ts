/**
 * Plays int16le mono PCM from TTS events (Kokoro default 24 kHz).
 * Queues sentence chunks so playback of N covers synthesis of N+1 (ADR 0006).
 */

export interface PcmPlayer {
  enqueue: (base64: string, sampleRate: number) => void;
  reset: () => void;
  stop: () => void;
  /** True while PCM is still queued or scheduled ahead of the AudioContext clock. */
  hasBufferedAudio: () => boolean;
  /** Smoothed 0..1 output level while TTS audio is in the graph. */
  getLevel: () => number;
  /** Resolves when scheduled TTS PCM has finished playing (plus a short tail). */
  whenDrained: (tailMs?: number) => Promise<void>;
}

export function createPcmPlayer(): PcmPlayer {
  let ctx: AudioContext | undefined;
  let analyser: AnalyserNode | undefined;
  let nextTime = 0;
  const pending: ArrayBuffer[] = [];
  let sampleRate = 24_000;
  let pumping = false;
  /** Leftover odd byte from a prior chunk (int16 must stay aligned). */
  let oddByte: number | undefined;
  let smoothLevel = 0;
  const levelBuf = new Uint8Array(128);

  const ensureCtx = (rate: number): AudioContext => {
    if (ctx && Math.abs(ctx.sampleRate - rate) > 1) {
      void ctx.close();
      ctx = undefined;
      analyser = undefined;
      nextTime = 0;
    }
    ctx ??= new AudioContext({ sampleRate: rate });
    if (!analyser) {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.75;
      analyser.connect(ctx.destination);
    }
    return ctx;
  };

  const pump = async (): Promise<void> => {
    if (pumping) return;
    pumping = true;
    try {
      const audio = ensureCtx(sampleRate);
      if (audio.state === 'suspended') await audio.resume();
      const sink = analyser ?? audio.destination;
      while (pending.length > 0) {
        const buf = pending.shift()!;
        const int16 = new Int16Array(buf);
        if (int16.length === 0) continue;
        const f32 = new Float32Array(int16.length);
        for (let i = 0; i < int16.length; i++) {
          f32[i] = (int16[i] ?? 0) / 32768;
        }
        const audioBuf = audio.createBuffer(1, f32.length, sampleRate);
        audioBuf.copyToChannel(f32, 0);
        const src = audio.createBufferSource();
        src.buffer = audioBuf;
        src.connect(sink);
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
      const incoming = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) incoming[i] = binary.charCodeAt(i);

      // Merge leftover odd byte so int16 samples never misalign across chunks.
      let bytes: Uint8Array;
      if (oddByte !== undefined) {
        bytes = new Uint8Array(1 + incoming.length);
        bytes[0] = oddByte;
        bytes.set(incoming, 1);
        oddByte = undefined;
      } else {
        bytes = incoming;
      }
      if (bytes.byteLength % 2 === 1) {
        oddByte = bytes[bytes.byteLength - 1];
        bytes = bytes.subarray(0, bytes.byteLength - 1);
      }
      if (bytes.byteLength === 0) return;

      const aligned = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(aligned).set(bytes);
      pending.push(aligned);
      void pump();
    },
    hasBufferedAudio() {
      if (pending.length > 0) return true;
      if (!ctx || nextTime <= 0) return false;
      return ctx.currentTime < nextTime - 0.02;
    },
    getLevel() {
      if (!analyser || !ctx) {
        smoothLevel *= 0.9;
        return smoothLevel;
      }
      // Decay once playback queue is drained past the scheduled horizon.
      if (ctx.currentTime > nextTime + 0.08 && pending.length === 0) {
        smoothLevel *= 0.88;
        return smoothLevel;
      }
      analyser.getByteTimeDomainData(levelBuf);
      let sum = 0;
      for (let i = 0; i < levelBuf.length; i += 1) {
        const v = ((levelBuf[i] ?? 128) - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / levelBuf.length);
      const target = Math.min(1, rms * 4.2);
      smoothLevel += (target - smoothLevel) * 0.28;
      return smoothLevel;
    },
    whenDrained(tailMs = 250) {
      return new Promise<void>((resolve) => {
        const started = Date.now();
        const tick = (): void => {
          const audio = ctx;
          const drained =
            pending.length === 0 &&
            (!audio || nextTime <= 0 || audio.currentTime >= nextTime - 0.01);
          if (drained) {
            window.setTimeout(() => resolve(), Math.max(0, tailMs));
            return;
          }
          if (Date.now() - started > 120_000) {
            resolve();
            return;
          }
          window.setTimeout(tick, 40);
        };
        tick();
      });
    },
    reset() {
      pending.length = 0;
      nextTime = 0;
      oddByte = undefined;
      smoothLevel = 0;
    },
    stop() {
      pending.length = 0;
      nextTime = 0;
      oddByte = undefined;
      smoothLevel = 0;
      analyser = undefined;
      void ctx?.close();
      ctx = undefined;
    },
  };
}
