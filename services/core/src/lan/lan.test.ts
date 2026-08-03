import { afterEach, describe, expect, it } from 'vitest';
import type { IncomingMessage } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startCoreServer, type CoreServer } from '../server.js';
import { createCoreStore } from '../store.js';
import { createModelRuntime } from '../chat/runtime.js';
import { createLanRuntime, gateLanRequest } from '../lan/runtime.js';

const leftovers: string[] = [];
const prevData = process.env['JARVIS_DATA_DIR'];

afterEach(async () => {
  if (prevData === undefined) delete process.env['JARVIS_DATA_DIR'];
  else process.env['JARVIS_DATA_DIR'] = prevData;
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

function fakeReq(
  addr: string,
  pathname: string,
  init: { method?: string; origin?: string; authorization?: string } = {},
): IncomingMessage {
  return {
    method: init.method ?? 'GET',
    url: pathname,
    headers: {
      ...(init.origin ? { origin: init.origin } : {}),
      ...(init.authorization ? { authorization: init.authorization } : {}),
    },
    socket: { remoteAddress: addr },
  } as IncomingMessage;
}

describe('LAN gate', () => {
  it('rejects public peers, requires token off-loopback, and blocks desktop-only paths', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-lan-gate-'));
    leftovers.push(dir);
    process.env['JARVIS_DATA_DIR'] = dir;
    const lan = await createLanRuntime({ host: '0.0.0.0' });

    expect(
      (await gateLanRequest(lan, fakeReq('8.8.8.8', '/health'), '/health')).ok,
    ).toBe(false);

    const unauth = await gateLanRequest(lan, fakeReq('192.168.1.20', '/v1/chat'), '/v1/chat');
    expect(unauth.ok).toBe(false);
    if (!unauth.ok) expect(unauth.status).toBe(401);

    const desktop = await gateLanRequest(
      lan,
      fakeReq('192.168.1.20', '/v1/lan/pairing', { method: 'POST' }),
      '/v1/lan/pairing',
    );
    expect(desktop.ok).toBe(false);
    if (!desktop.ok) expect(desktop.error).toBe('desktop_only');

    const { code } = await lan.store.createPairing();
    const redeemed = await lan.store.redeemPairing(code, 'TestPhone');
    expect('token' in redeemed).toBe(true);
    if (!('token' in redeemed)) return;

    const auth = await gateLanRequest(
      lan,
      fakeReq('192.168.1.20', '/v1/mobile/status', {
        authorization: `Bearer ${redeemed.token}`,
        origin: 'http://192.168.1.5:4820',
      }),
      '/v1/mobile/status',
    );
    expect(auth.ok).toBe(true);

    await lan.store.revoke(redeemed.device.id);
    const revoked = await gateLanRequest(
      lan,
      fakeReq('192.168.1.20', '/v1/mobile/status', {
        authorization: `Bearer ${redeemed.token}`,
      }),
      '/v1/mobile/status',
    );
    expect(revoked.ok).toBe(false);

    const badOrigin = await gateLanRequest(
      lan,
      fakeReq('192.168.1.20', '/v1/mobile/status', {
        authorization: `Bearer ${redeemed.token}`,
        origin: 'https://evil.example',
      }),
      '/v1/mobile/status',
    );
    expect(badOrigin.ok).toBe(false);
  });
});

describe('LAN HTTP pairing API', () => {
  let core: CoreServer | undefined;

  afterEach(async () => {
    await core?.shutdown();
    core = undefined;
  });

  it('pairs on loopback, serves /m, and rejects unauthenticated mobile status from API misuse', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-lan-api-'));
    leftovers.push(dir);
    process.env['JARVIS_DATA_DIR'] = dir;

    core = await startCoreServer({
      port: 0,
      store: createCoreStore(),
      model: createModelRuntime({ providerId: 'mock', profileId: 'mock' }),
      forceMockVoice: true,
    });
    const base = `http://127.0.0.1:${core.port}`;

    const mobile = await fetch(`${base}/m/`);
    expect(mobile.status).toBe(200);
    expect(await mobile.text()).toContain('JARVIS');

    const pairing = await fetch(`${base}/v1/lan/pairing`, { method: 'POST' });
    expect(pairing.status).toBe(200);
    const pairBody = (await pairing.json()) as { code: string };
    expect(pairBody.code).toMatch(/^\d{6}$/);

    const redeem = await fetch(`${base}/v1/lan/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairBody.code, deviceName: 'Pixel' }),
    });
    expect(redeem.status).toBe(200);
    const tokenBody = (await redeem.json()) as { token: string };
    expect(tokenBody.token.length).toBeGreaterThan(10);

    // Replay pairing code.
    const replay = await fetch(`${base}/v1/lan/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairBody.code, deviceName: 'Other' }),
    });
    expect(replay.status).toBe(400);
    expect(((await replay.json()) as { error: string }).error).toBe('code_already_used');

    const status = await fetch(`${base}/v1/mobile/status`, {
      headers: { authorization: `Bearer ${tokenBody.token}` },
    });
    expect(status.status).toBe(200);
    const st = (await status.json()) as { project?: { rootPath?: string } };
    expect(st.project?.rootPath).toBeUndefined();

    const projects = await fetch(`${base}/v1/mobile/projects`, {
      headers: { authorization: `Bearer ${tokenBody.token}` },
    });
    expect(projects.status).toBe(200);
    const plist = (await projects.json()) as {
      projects: Array<{ key: string; displayName: string; rootPath?: string }>;
    };
    expect(Array.isArray(plist.projects)).toBe(true);
    for (const p of plist.projects) {
      expect(p.rootPath).toBeUndefined();
      expect(p.key).toMatch(/^[a-f0-9]{24}$/);
    }
  });
});
