import { afterEach, describe, expect, it } from 'vitest';
import { startCoreServer, type CoreServer } from './server.js';

let core: CoreServer | undefined;

afterEach(async () => {
  await core?.shutdown();
  core = undefined;
});

describe('core server', () => {
  it('serves /health on loopback', async () => {
    core = await startCoreServer({ port: 0 });
    const res = await fetch(`http://127.0.0.1:${core.port}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; version: string; uptimeMs: number };
    expect(body.status).toBe('ok');
    expect(body.uptimeMs).toBeGreaterThanOrEqual(0);
  });

  it('returns 404 for unknown routes', async () => {
    core = await startCoreServer({ port: 0 });
    const res = await fetch(`http://127.0.0.1:${core.port}/nope`);
    expect(res.status).toBe(404);
  });

  it('shuts down cleanly and stops accepting connections', async () => {
    core = await startCoreServer({ port: 0 });
    const { port } = core;
    await core.shutdown();
    core = undefined;
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
  });
});
