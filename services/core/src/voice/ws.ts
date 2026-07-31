import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Server } from 'node:http';
import type { VoiceRuntime } from './runtime.js';

/**
 * PCM uplink from the webview (ADR 0005). Binary frames are int16le mono;
 * JSON control messages handle hello / device changes / stop. Raw audio is
 * processed in memory only.
 */
export function attachVoiceWebSocket(
  server: Server,
  voice: VoiceRuntime,
): { close: () => Promise<void> } {
  const wss = new WebSocketServer({ noServer: true });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const host = req.headers.host ?? '127.0.0.1';
    const url = new URL(req.url ?? '/', `http://${host}`);
    if (url.pathname !== '/v1/voice/audio') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };

  server.on('upgrade', onUpgrade);

  wss.on('connection', (ws: WebSocket) => {
    let sampleRate = 16_000;
    const unsub = voice.subscribe((event) => {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify(event));
      }
    });
    voice.setMicStreaming(true);

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        if (buf.byteLength < 2 || buf.byteLength % 2 !== 0) return;
        // Copy so Int16Array alignment is always valid (ws buffers can be odd-offset).
        const aligned = new Uint8Array(buf.byteLength);
        aligned.set(buf);
        const samples = new Int16Array(aligned.buffer);
        voice.pushPcm(samples, sampleRate, Date.now());
        return;
      }
      const text = Buffer.isBuffer(data)
        ? data.toString('utf8')
        : typeof data === 'string'
          ? data
          : Buffer.from(data as ArrayBuffer).toString('utf8');
      let msg: unknown;
      try {
        msg = JSON.parse(text) as unknown;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      const rec = msg as Record<string, unknown>;
      if (rec['type'] === 'hello' && typeof rec['sampleRate'] === 'number') {
        sampleRate = rec['sampleRate'];
        voice.setMicStreaming(true);
        ws.send(JSON.stringify({ type: 'voice.hello.ack', sampleRate }));
        return;
      }
      if (rec['type'] === 'device_changed') {
        voice.onDeviceChanged();
        return;
      }
      if (rec['type'] === 'mic_stopped') {
        voice.setMicStreaming(false);
      }
    });

    ws.on('close', () => {
      unsub();
      voice.setMicStreaming(false);
    });
  });

  return {
    close: () =>
      new Promise((resolve) => {
        server.off('upgrade', onUpgrade);
        wss.close(() => resolve());
      }),
  };
}
