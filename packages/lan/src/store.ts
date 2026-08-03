import { createHash, randomBytes, randomInt } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { jarvisDataDir } from '@jarvis/brain-index';

export function lanDir(): string {
  return path.join(jarvisDataDir(), 'lan');
}

export function devicesPath(): string {
  return path.join(lanDir(), 'devices.json');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateDeviceToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Six-digit numeric pairing code (no leading-zero ambiguity as string). */
export function generatePairingCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function isLoopbackAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  const a = addr.replace(/^::ffff:/, '');
  return a === '127.0.0.1' || a === '::1' || a === 'localhost';
}

/** RFC1918 + link-local + loopback — never a public Internet address. */
export function isPrivateOrLocalAddress(addr: string): boolean {
  const a = addr.replace(/^::ffff:/, '');
  if (isLoopbackAddress(a)) return true;
  if (a.startsWith('10.')) return true;
  if (a.startsWith('192.168.')) return true;
  if (a.startsWith('169.254.')) return true;
  const m = /^172\.(\d+)\./.exec(a);
  if (m) {
    const n = Number(m[1]);
    if (n >= 16 && n <= 31) return true;
  }
  // IPv6 ULA / link-local
  if (a.startsWith('fc') || a.startsWith('fd') || a.startsWith('fe80:')) return true;
  return false;
}

/**
 * Resolve bind host from env. Default loopback.
 * `lan` / `0.0.0.0` bind all interfaces so desktop (127.0.0.1) and phones on
 * Wi‑Fi both work; connection policy still rejects non-private peers.
 * Public addresses are rejected. Mobile QR uses {@link firstPrivateIPv4}.
 */
export function resolveBindHost(raw: string | undefined): string {
  const value = (raw ?? '127.0.0.1').trim() || '127.0.0.1';
  if (value === '127.0.0.1' || value === 'localhost' || value === '::1') {
    return value === 'localhost' ? '127.0.0.1' : value;
  }
  if (value === 'lan' || value === '0.0.0.0') {
    // Require a private iface so QR/mobile URL can advertise a reachable IP.
    if (value === 'lan' && !firstPrivateIPv4()) {
      throw new Error('JARVIS_CORE_HOST=lan but no private IPv4 interface was found');
    }
    return '0.0.0.0';
  }
  if (!isPrivateOrLocalAddress(value)) {
    throw new Error(
      `Refusing to bind Jarvis Core to public address "${value}". Use 127.0.0.1, a private LAN IP, lan, or 0.0.0.0.`,
    );
  }
  return value;
}

export function firstPrivateIPv4(): string | undefined {
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const e of entries) {
      if (e.internal || e.family !== 'IPv4') continue;
      if (isPrivateOrLocalAddress(e.address) && !isLoopbackAddress(e.address)) {
        return e.address;
      }
    }
  }
  return undefined;
}

export interface DeviceRecord {
  id: string;
  name: string;
  tokenHash: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt?: string;
}

export interface PairingRecord {
  code: string;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
}

interface StoreFile {
  devices: DeviceRecord[];
  pairings: PairingRecord[];
}

const PAIRING_TTL_MS = 5 * 60 * 1000;
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export class LanDeviceStore {
  private data: StoreFile = { devices: [], pairings: [] };
  private loaded = false;

  async load(): Promise<void> {
    await mkdir(lanDir(), { recursive: true });
    try {
      const raw = await readFile(devicesPath(), 'utf8');
      const parsed = JSON.parse(raw) as StoreFile;
      this.data = {
        devices: Array.isArray(parsed.devices) ? parsed.devices : [],
        pairings: Array.isArray(parsed.pairings) ? parsed.pairings : [],
      };
    } catch {
      this.data = { devices: [], pairings: [] };
    }
    this.loaded = true;
  }

  private async save(): Promise<void> {
    await mkdir(lanDir(), { recursive: true });
    await writeFile(devicesPath(), JSON.stringify(this.data, null, 2), 'utf8');
  }

  private async ensure(): Promise<void> {
    if (!this.loaded) await this.load();
  }

  async createPairing(): Promise<{ code: string; expiresAt: string }> {
    await this.ensure();
    const now = Date.now();
    // Drop expired/used pairings.
    this.data.pairings = this.data.pairings.filter(
      (p) => !p.usedAt && Date.parse(p.expiresAt) > now,
    );
    const code = generatePairingCode();
    const expiresAt = new Date(now + PAIRING_TTL_MS).toISOString();
    this.data.pairings.push({
      code,
      createdAt: new Date(now).toISOString(),
      expiresAt,
    });
    await this.save();
    return { code, expiresAt };
  }

  /**
   * Redeem a pairing code once. Returns plaintext token (shown only now).
   * Rejects expired, reused, or unknown codes (replay-safe).
   */
  async redeemPairing(
    code: string,
    deviceName: string,
  ): Promise<{ device: DeviceRecord; token: string } | { error: string }> {
    await this.ensure();
    const normalized = code.trim();
    if (!/^\d{6}$/.test(normalized)) return { error: 'invalid_code' };
    const name = deviceName.trim().slice(0, 80) || 'Mobile device';
    const now = Date.now();
    const pairing = this.data.pairings.find((p) => p.code === normalized);
    if (!pairing) return { error: 'unknown_code' };
    if (pairing.usedAt) return { error: 'code_already_used' };
    if (Date.parse(pairing.expiresAt) <= now) return { error: 'code_expired' };

    pairing.usedAt = new Date(now).toISOString();
    const token = generateDeviceToken();
    const device: DeviceRecord = {
      id: newDeviceId(),
      name,
      tokenHash: hashToken(token),
      createdAt: new Date(now).toISOString(),
      lastSeenAt: new Date(now).toISOString(),
      expiresAt: new Date(now + TOKEN_TTL_MS).toISOString(),
    };
    this.data.devices.push(device);
    await this.save();
    return { device, token };
  }

  async authenticate(token: string): Promise<DeviceRecord | undefined> {
    await this.ensure();
    const hash = hashToken(token);
    const now = Date.now();
    const device = this.data.devices.find((d) => d.tokenHash === hash);
    if (!device) return undefined;
    if (device.revokedAt) return undefined;
    if (Date.parse(device.expiresAt) <= now) return undefined;
    device.lastSeenAt = new Date(now).toISOString();
    // Extend sliding expiry on use.
    device.expiresAt = new Date(now + TOKEN_TTL_MS).toISOString();
    await this.save();
    return { ...device };
  }

  async listDevices(): Promise<Array<Omit<DeviceRecord, 'tokenHash'>>> {
    await this.ensure();
    return this.data.devices.map((d) => {
      const { tokenHash, ...rest } = d;
      void tokenHash;
      return rest;
    });
  }

  async revoke(id: string): Promise<boolean> {
    await this.ensure();
    const device = this.data.devices.find((d) => d.id === id);
    if (!device) return false;
    if (!device.revokedAt) {
      device.revokedAt = new Date().toISOString();
      await this.save();
    }
    return true;
  }
}

function newDeviceId(): string {
  const b = randomBytes(16);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
