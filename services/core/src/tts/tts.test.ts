import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTtsRuntime } from './runtime.js';

const leftovers: string[] = [];

afterEach(async () => {
  delete process.env['JARVIS_TTS'];
  delete process.env['FISH_API_KEY'];
  delete process.env['JARVIS_FISH_REFERENCE_ID'];
  delete process.env['JARVIS_FISH_BASE_URL'];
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

  it('auto-picks em_alex when the spoken text is Spanish', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-tts-'));
    leftovers.push(dir);
    const tts = await createTtsRuntime({ forceMock: true, dataDir: dir });
    let voice: string | undefined;
    for await (const ev of tts.speak({
      text: 'Dale — lo paso a Coding y te aviso cuando esté listo.',
    })) {
      if (ev.type === 'tts.started') voice = ev.voice;
    }
    expect(voice).toBe('em_alex');
  });

  it('keeps the English blend when the spoken text is English', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-tts-'));
    leftovers.push(dir);
    const tts = await createTtsRuntime({ forceMock: true, dataDir: dir });
    let voice: string | undefined;
    for await (const ev of tts.speak({
      text: "Coding is on it — I'll ping you when it's done.",
    })) {
      if (ev.type === 'tts.started') voice = ev.voice;
    }
    expect(voice).toContain('bm_fable');
  });

  it('seeds Fish from env and allows the Fish base URL', async () => {
    process.env['JARVIS_TTS'] = 'fish';
    process.env['FISH_API_KEY'] = 'test-key';
    process.env['JARVIS_FISH_REFERENCE_ID'] = 'fish-voice-abc';
    process.env['JARVIS_FISH_BASE_URL'] = 'https://api.fish.audio';

    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-tts-'));
    leftovers.push(dir);
    const tts = await createTtsRuntime({ dataDir: dir });
    const config = await tts.getConfig();
    expect(config.provider).toBe('fish');
    expect(config.voice).toBe('fish-voice-abc');
    expect(config.baseUrl).toBe('https://api.fish.audio');

    await expect(
      tts.setConfig({ provider: 'fish', baseUrl: 'https://api.fish.audio', voice: 'fish-voice-abc' }),
    ).resolves.toMatchObject({ provider: 'fish' });

    const profile = await tts.profile();
    expect(profile.provider).toBe('fish');
    expect(profile.voice).toBe('fish-voice-abc');
  });

  it('does not auto-switch Spanish voice when provider is fish', async () => {
    process.env['JARVIS_TTS'] = 'fish';
    process.env['FISH_API_KEY'] = 'test-key';
    process.env['JARVIS_FISH_REFERENCE_ID'] = 'fish-voice-abc';

    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-tts-'));
    leftovers.push(dir);
    const tts = await createTtsRuntime({ forceMock: true, dataDir: dir });
    let voice: string | undefined;
    for await (const ev of tts.speak({
      text: 'Dale — lo paso a Coding y te aviso cuando esté listo.',
    })) {
      if (ev.type === 'tts.started') voice = ev.voice;
    }
    expect(voice).toBe('fish-voice-abc');
  });

  it('queues speaks in order and does not abort the first for the second', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-tts-'));
    leftovers.push(dir);
    const tts = await createTtsRuntime({ forceMock: true, dataDir: dir });
    const order: string[] = [];
    const unsub = tts.subscribe((ev) => {
      if (ev.type === 'tts.started') order.push('start');
      if (ev.type === 'tts.completed') {
        order.push('done');
        tts.notifyPlaybackDone();
      }
    });

    const first = (async () => {
      for await (const ev of tts.speak({ text: 'First utterance please.' })) {
        void ev;
      }
    })();
    const second = (async () => {
      for await (const ev of tts.speak({ text: 'Second utterance please.' })) {
        void ev;
      }
    })();
    await Promise.all([first, second]);
    unsub();

    expect(order.join(',')).toBe('start,done,start,done');
  });

  it('broadcast:false keeps events off the bus (HTTP speak path)', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-tts-'));
    leftovers.push(dir);
    const tts = await createTtsRuntime({ forceMock: true, dataDir: dir });
    let busStarts = 0;
    const unsub = tts.subscribe((ev) => {
      if (ev.type === 'tts.started') busStarts += 1;
    });
    let iterStarts = 0;
    for await (const ev of tts.speak(
      { text: 'Only the iterator should hear this.' },
      { broadcast: false },
    )) {
      if (ev.type === 'tts.started') iterStarts += 1;
    }
    unsub();
    expect(iterStarts).toBe(1);
    expect(busStarts).toBe(0);
  });

  it('clearPending drops queued jobs without cutting the current one', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-tts-'));
    leftovers.push(dir);
    const tts = await createTtsRuntime({ forceMock: true, dataDir: dir });
    let started = 0;
    let completed = 0;
    const unsub = tts.subscribe((ev) => {
      if (ev.type === 'tts.started') {
        started += 1;
        if (started === 1) {
          // Enqueue + clear while the first job is still synthesizing.
          void (async () => {
            for await (const e of tts.speak({ text: 'Drop this one.' })) {
              void e;
            }
          })();
          tts.clearPending();
        }
      }
      if (ev.type === 'tts.completed') completed += 1;
    });

    for await (const ev of tts.speak({ text: 'Keep this one.' })) {
      void ev;
    }
    unsub();

    expect(started).toBe(1);
    expect(completed).toBe(1);
  });
});

