import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTtsRuntime } from './runtime.js';

const leftovers: string[] = [];

afterEach(async () => {
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('TtsRuntime', () => {
  it('defaults to kokoro config, speaks via mock when forced, and records telemetry', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-tts-'));
    leftovers.push(dir);
    const tts = await createTtsRuntime({ forceMock: true, dataDir: dir });
    const config = await tts.getConfig();
    expect(config.provider).toBe('kokoro');
    expect(config.voice).toContain('bm_fable');

    await tts.setConfig({ provider: 'mock', voice: 'mock', speed: 1 });
    const events = [];
    for await (const ev of tts.speak({ text: 'Systems are online. Local voice is ready.' })) {
      events.push(ev.type);
    }
    expect(events).toContain('tts.started');
    expect(events).toContain('tts.pcm');
    expect(events).toContain('tts.completed');

    const telemetry = await tts.recentTelemetry();
    expect(telemetry.length).toBeGreaterThan(0);
    expect(telemetry.at(-1)?.ok).toBe(true);
    expect(telemetry.at(-1)?.sentences).toBeGreaterThanOrEqual(2);
  });

  it('rejects non-loopback baseUrl', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-tts-'));
    leftovers.push(dir);
    const tts = await createTtsRuntime({ forceMock: true, dataDir: dir });
    await expect(tts.setConfig({ baseUrl: 'https://evil.example' })).rejects.toThrow(/loopback/);
  });
});
