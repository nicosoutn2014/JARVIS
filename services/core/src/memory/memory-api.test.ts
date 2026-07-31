import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startCoreServer, type CoreServer } from '../server.js';
import { createCoreStore } from '../store.js';
import { createModelRuntime } from '../chat/runtime.js';

const leftovers: string[] = [];
const previousData = process.env['JARVIS_DATA_DIR'];

afterEach(async () => {
  if (previousData === undefined) delete process.env['JARVIS_DATA_DIR'];
  else process.env['JARVIS_DATA_DIR'] = previousData;
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

async function makeProject(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-mem-proj-'));
  leftovers.push(dir);
  await mkdir(path.join(dir, 'src'));
  await writeFile(path.join(dir, 'src', 'a.ts'), 'export {}\n', 'utf8');
  return dir;
}

describe('persistent memory API', () => {
  it('recalls a project convention with source after core restart', async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-mem-data-'));
    leftovers.push(dataDir);
    process.env['JARVIS_DATA_DIR'] = dataDir;
    const projectDir = await makeProject();

    let core: CoreServer | undefined = await startCoreServer({
      port: 0,
      store: createCoreStore(),
      model: createModelRuntime({ providerId: 'mock', profileId: 'mock' }),
      forceMockVoice: true,
    });
    const base1 = `http://127.0.0.1:${core.port}`;

    const selected = await fetch(`${base1}/v1/project`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: projectDir }),
    });
    expect(selected.status).toBe(200);

    const saved = await fetch(`${base1}/v1/memory`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content: 'Use pnpm, never npm, in this repo.',
        kind: 'project',
        source: 'user confirmation after task',
        confidence: 1,
        sensitivity: 'normal',
      }),
    });
    expect(saved.status).toBe(200);
    const savedBody = (await saved.json()) as {
      memory: { id: string; content: string; source: string };
    };
    expect(savedBody.memory.content).toContain('pnpm');
    await core.shutdown();
    core = undefined;

    // Fresh core process simulation — same data dir, new store.
    core = await startCoreServer({
      port: 0,
      store: createCoreStore(),
      model: createModelRuntime({ providerId: 'mock', profileId: 'mock' }),
      forceMockVoice: true,
    });
    const base2 = `http://127.0.0.1:${core.port}`;
    await fetch(`${base2}/v1/project`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: projectDir }),
    });

    const search = await fetch(
      `${base2}/v1/memory/search?q=${encodeURIComponent('pnpm npm')}`,
    );
    expect(search.status).toBe(200);
    const hits = (await search.json()) as {
      hits: Array<{ content: string; source: string }>;
    };
    expect(hits.hits.length).toBeGreaterThan(0);
    expect(hits.hits[0]!.content).toContain('pnpm');
    expect(hits.hits[0]!.source).toContain('user confirmation');

    await core.shutdown();
  });
});
