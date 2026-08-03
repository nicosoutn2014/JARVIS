import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LanDeviceStore,
  RateLimiter,
  hashToken,
  isPrivateOrLocalAddress,
  resolveBindHost,
  originAllowedForLan,
  isPublicLanPath,
} from './index.js';

const leftovers: string[] = [];
const prev = process.env['JARVIS_DATA_DIR'];

afterEach(async () => {
  if (prev === undefined) delete process.env['JARVIS_DATA_DIR'];
  else process.env['JARVIS_DATA_DIR'] = prev;
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

async function withDataDir(): Promise<LanDeviceStore> {
  const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-lan-'));
  leftovers.push(dir);
  process.env['JARVIS_DATA_DIR'] = dir;
  const store = new LanDeviceStore();
  await store.load();
  return store;
}

describe('resolveBindHost', () => {
  it('defaults and accepts private IPs; rejects public', () => {
    expect(resolveBindHost(undefined)).toBe('127.0.0.1');
    expect(resolveBindHost('192.168.1.10')).toBe('192.168.1.10');
    expect(resolveBindHost('0.0.0.0')).toBe('0.0.0.0');
    // `lan` binds all interfaces (desktop loopback + Wi‑Fi); QR uses private IP.
    expect(resolveBindHost('lan')).toBe('0.0.0.0');
    expect(() => resolveBindHost('8.8.8.8')).toThrow(/public/);
  });
});

describe('isPrivateOrLocalAddress', () => {
  it('classifies RFC1918 and rejects public', () => {
    expect(isPrivateOrLocalAddress('10.0.0.1')).toBe(true);
    expect(isPrivateOrLocalAddress('172.16.0.1')).toBe(true);
    expect(isPrivateOrLocalAddress('1.1.1.1')).toBe(false);
  });
});

describe('pairing + tokens', () => {
  it('issues a token once; rejects replay and expired codes', async () => {
    const store = await withDataDir();
    const { code } = await store.createPairing();
    const first = await store.redeemPairing(code, 'Pixel');
    expect('token' in first).toBe(true);
    if (!('token' in first)) return;
    expect(first.token.length).toBeGreaterThan(20);
    expect(hashToken(first.token)).toBe(first.device.tokenHash);

    const replay = await store.redeemPairing(code, 'Other');
    expect(replay).toEqual({ error: 'code_already_used' });

    const auth = await store.authenticate(first.token);
    expect(auth?.name).toBe('Pixel');

    await store.revoke(first.device.id);
    expect(await store.authenticate(first.token)).toBeUndefined();
  });

  it('rejects unknown and expired pairing codes', async () => {
    const store = await withDataDir();
    expect(await store.redeemPairing('000000', 'x')).toEqual({ error: 'unknown_code' });

    const { code } = await store.createPairing();
    // Force expiry by rewriting file through redeem after manual age — use private API via create + mutate.
    const pairing = (store as unknown as { data: { pairings: Array<{ code: string; expiresAt: string }> } })
      .data.pairings[0]!;
    expect(pairing.code).toBe(code);
    pairing.expiresAt = '2000-01-01T00:00:00.000Z';
    expect(await store.redeemPairing(code, 'x')).toEqual({ error: 'code_expired' });
  });
});

describe('RateLimiter', () => {
  it('blocks after limit', () => {
    const rl = new RateLimiter(3, 60_000);
    expect(rl.allow('a')).toBe(true);
    expect(rl.allow('a')).toBe(true);
    expect(rl.allow('a')).toBe(true);
    expect(rl.allow('a')).toBe(false);
    expect(rl.allow('b')).toBe(true);
  });
});

describe('origin + public paths', () => {
  it('allows mobile origin on LAN bind', () => {
    expect(originAllowedForLan('http://192.168.1.5:4820', '192.168.1.5', false)).toBe(true);
    expect(originAllowedForLan('https://evil.example', '192.168.1.5', false)).toBe(false);
    expect(isPublicLanPath('/v1/lan/pair')).toBe(true);
    expect(isPublicLanPath('/v1/chat')).toBe(false);
  });
});
