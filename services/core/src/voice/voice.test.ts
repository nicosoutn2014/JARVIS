import { afterEach, describe, expect, it } from 'vitest';
import { startCoreServer, type CoreServer } from '../server.js';
import { createCoreStore } from '../store.js';
import { createModelRuntime } from '../chat/runtime.js';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

let core: CoreServer | undefined;
const leftovers: string[] = [];

afterEach(async () => {
  await core?.shutdown();
  core = undefined;
  const { rm } = await import('node:fs/promises');
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
}, 20_000);

async function boot(): Promise<CoreServer> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-voice-'));
  leftovers.push(dir);
  await mkdir(path.join(dir, 'docs'));
  await writeFile(path.join(dir, 'docs', 'readme.md'), '# Hello\n', 'utf8');
  core = await startCoreServer({
    port: 0,
    store: createCoreStore(),
    model: createModelRuntime({ providerId: 'mock', profileId: 'mock' }),
    forceMockVoice: true,
  });
  const selected = await fetch(`http://127.0.0.1:${core.port}/v1/project`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: dir }),
  });
  expect(selected.status).toBe(200);
  return core;
}

describe('voice API', () => {
  it('starts, reports sleeping, and accepts a wake inject', async () => {
    const c = await boot();
    const base = `http://127.0.0.1:${c.port}`;

    const before = await fetch(`${base}/v1/voice`);
    expect(before.status).toBe(200);
    const beforeBody = (await before.json()) as { enabled: boolean; state: string };
    expect(beforeBody.enabled).toBe(false);

    const started = await fetch(`${base}/v1/voice/start`, { method: 'POST' });
    expect(started.status).toBe(200);
    const startedBody = (await started.json()) as {
      enabled: boolean;
      state: string;
      persistRawAudio: boolean;
    };
    expect(startedBody.enabled).toBe(true);
    expect(startedBody.state).toBe('sleeping');
    expect(startedBody.persistRawAudio).toBe(false);

    const wake = await fetch(`${base}/v1/voice/wake`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keyword: 'hey jarvis' }),
    });
    expect(wake.status).toBe(200);
    await new Promise((r) => setTimeout(r, 30));
    const after = (await (await fetch(`${base}/v1/voice`)).json()) as { state: string };
    expect(after.state).toBe('listening');
  });

  it('accepts PCM over the voice WebSocket', async () => {
    const c = await boot();
    await fetch(`http://127.0.0.1:${c.port}/v1/voice/start`, { method: 'POST' });

    const events: unknown[] = [];
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${c.port}/v1/voice/audio`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('timeout'));
      }, 3_000);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'hello', sampleRate: 16_000 }));
      });
      ws.on('message', (data) => {
        const raw = typeof data === 'string' ? data : Buffer.from(data as Buffer).toString('utf8');
        const parsed = JSON.parse(raw) as { type?: string };
        events.push(parsed);
        if (parsed.type === 'voice.hello.ack') {
          const pcm = Buffer.alloc(640);
          ws.send(pcm);
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      });
      ws.on('error', reject);
    });

    expect(events.some((e) => (e as { type?: string }).type === 'voice.hello.ack')).toBe(true);
  }, 10_000);
});
