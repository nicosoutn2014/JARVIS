/**
 * Microphone capture for the voice pipeline (ADR 0005).
 * Streams int16le mono PCM to the core over WebSocket. Never writes audio to disk.
 */

const CORE_WS = 'ws://127.0.0.1:4820/v1/voice/audio';
const TARGET_RATE = 16_000;

export type MicPermissionState = 'unknown' | 'granted' | 'denied' | 'prompt';

export interface VoiceCapture {
  start: () => Promise<void>;
  stop: () => void;
  permission: () => MicPermissionState;
  /** JSON control frame to the voice WS (e.g. tts.playback.done). */
  sendControl: (msg: Record<string, unknown>) => void;
}

export function createVoiceCapture(options: {
  onEvent?: (event: unknown) => void;
  onError?: (message: string) => void;
  onPermission?: (state: MicPermissionState) => void;
  wsUrl?: string;
}): VoiceCapture {
  let media: MediaStream | undefined;
  let audioCtx: AudioContext | undefined;
  let processor: ScriptProcessorNode | undefined;
  let ws: WebSocket | undefined;
  let permission: MicPermissionState = 'unknown';

  const stop = (): void => {
    try {
      ws?.send(JSON.stringify({ type: 'mic_stopped' }));
    } catch {
      // closing
    }
    ws?.close();
    ws = undefined;
    processor?.disconnect();
    processor = undefined;
    void audioCtx?.close();
    audioCtx = undefined;
    media?.getTracks().forEach((t) => t.stop());
    media = undefined;
  };

  const start = async (): Promise<void> => {
    stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      permission = 'denied';
      options.onPermission?.(permission);
      throw new Error('Microphone API unavailable');
    }

    try {
      // Wake/STT need a clean phrase — browser AEC/NS often mangle “Hey Jarvis”.
      media = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: true,
        },
        video: false,
      });
      permission = 'granted';
      options.onPermission?.(permission);
    } catch {
      permission = 'denied';
      options.onPermission?.(permission);
      throw new Error('Microphone permission denied');
    }

    const url = options.wsUrl ?? CORE_WS;
    ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';

    await new Promise<void>((resolve, reject) => {
      if (!ws) {
        reject(new Error('ws_missing'));
        return;
      }
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('Voice WebSocket failed'));
    });

    ws.send(JSON.stringify({ type: 'hello', sampleRate: TARGET_RATE }));
    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        try {
          options.onEvent?.(JSON.parse(ev.data) as unknown);
        } catch {
          // ignore malformed
        }
      }
    };

    audioCtx = new AudioContext();
    // WKWebView / Chromium often start suspended until resume() after a gesture
    // (Mic on). Without this, onaudioprocess never fires → wake never hears you.
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    const source = audioCtx.createMediaStreamSource(media);
    // ScriptProcessor is deprecated but universally available without a separate
    // worklet file; swap to AudioWorklet when we ship a bundled processor.
    processor = audioCtx.createScriptProcessor(4096, 1, 1);
    processor.onaudioprocess = (ev) => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const input = ev.inputBuffer.getChannelData(0);
      const resampled = downsampleTo16k(input, audioCtx?.sampleRate ?? 48_000);
      const pcm = floatToInt16(resampled);
      ws.send(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength));
    };
    source.connect(processor);
    // Keep the processor graph alive without playing mic to speakers (AEC/loop).
    processor.connect(audioCtx.createMediaStreamDestination());

    const onDeviceChange = (): void => {
      try {
        ws?.send(JSON.stringify({ type: 'device_changed' }));
      } catch {
        // ignore
      }
      options.onError?.('Audio device changed — recovering');
    };
    navigator.mediaDevices.addEventListener('devicechange', onDeviceChange);
  };

  return {
    start,
    stop,
    permission: () => permission,
    sendControl(msg) {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        // ignore
      }
    },
  };
}

function downsampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === TARGET_RATE) return input;
  const ratio = inputRate / TARGET_RATE;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    out[i] = input[Math.floor(i * ratio)] ?? 0;
  }
  return out;
}

function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i] ?? 0));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}
