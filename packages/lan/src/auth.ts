import type { IncomingMessage } from 'node:http';
import { isLoopbackAddress, isPrivateOrLocalAddress } from './store.js';

export function remoteAddress(req: IncomingMessage): string {
  const raw = req.socket.remoteAddress ?? '';
  return raw.replace(/^::ffff:/, '');
}

export function extractBearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
    const token = header.slice(7).trim();
    return token.length > 0 ? token : undefined;
  }
  return undefined;
}

export function extractTokenFromUrl(url: URL): string | undefined {
  const q = url.searchParams.get('token');
  return q && q.trim() !== '' ? q.trim() : undefined;
}

/** Paths reachable without a device token. */
export function isPublicLanPath(pathname: string): boolean {
  if (pathname === '/health') return true;
  if (pathname === '/m' || pathname.startsWith('/m/')) return true;
  if (pathname === '/v1/lan/pair') return true;
  return false;
}

/** Management + destructive APIs — loopback (desktop) only. */
export function isDesktopOnlyPath(pathname: string, method: string): boolean {
  if (pathname === '/v1/lan/pairing') return true;
  if (pathname === '/v1/lan/devices' || /^\/v1\/lan\/devices\//.test(pathname)) return true;
  if (pathname === '/v1/project' && method !== 'GET') return true;
  if (pathname === '/v1/project/browse') return true;
  if (pathname === '/v1/project/recents') return true;
  if (pathname === '/v1/project/roots') return true;
  if (pathname === '/v1/tools/invoke') return true;
  if (pathname === '/v1/brain' && method !== 'GET') return true;
  if (pathname === '/v1/brain/reindex') return true;
  if (pathname === '/v1/brain/candidates') return true;
  return false;
}

export function peerAllowed(addr: string, bindHost: string): boolean {
  if (isLoopbackAddress(addr)) return true;
  if (bindHost === '127.0.0.1' || bindHost === '::1') return false;
  return isPrivateOrLocalAddress(addr);
}

export function originAllowedForLan(
  origin: string | undefined,
  bindHost: string,
  loopbackPeer: boolean,
): boolean {
  if (origin === undefined || origin === 'null') return true;
  try {
    const url = new URL(origin);
    if (url.protocol === 'tauri:') return true;
    if (url.hostname === 'tauri.localhost') return true;
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return true;
    if (loopbackPeer) return false;
    if (url.hostname === bindHost) return true;
    if (bindHost === '0.0.0.0' && isPrivateOrLocalAddress(url.hostname)) return true;
    if (isPrivateOrLocalAddress(url.hostname)) return true;
    return false;
  } catch {
    return false;
  }
}
