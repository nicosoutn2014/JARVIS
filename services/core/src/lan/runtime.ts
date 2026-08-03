import {
  LanDeviceStore,
  RateLimiter,
  resolveBindHost,
  firstPrivateIPv4,
  isLoopbackAddress,
  extractBearerToken,
  isDesktopOnlyPath,
  isPublicLanPath,
  originAllowedForLan,
  peerAllowed,
  remoteAddress,
  type DeviceRecord,
} from '@jarvis/lan';
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface LanRuntime {
  bindHost: string;
  store: LanDeviceStore;
  pairLimiter: RateLimiter;
  apiLimiter: RateLimiter;
  mobileBaseUrl(port: number): string;
}

export async function createLanRuntime(options?: {
  host?: string;
}): Promise<LanRuntime> {
  const bindHost = resolveBindHost(options?.host ?? process.env['JARVIS_CORE_HOST']);
  const store = new LanDeviceStore();
  await store.load();
  return {
    bindHost,
    store,
    pairLimiter: new RateLimiter(10, 60_000),
    apiLimiter: new RateLimiter(120, 60_000),
    mobileBaseUrl(port) {
      // Prefer a phone-reachable LAN IP (never advertise loopback in the QR).
      const host =
        bindHost === '0.0.0.0' || bindHost === '127.0.0.1' || bindHost === '::1'
          ? (firstPrivateIPv4() ?? bindHost)
          : bindHost;
      return `http://${host}:${String(port)}/m`;
    },
  };
}

export type LanGateResult =
  | { ok: true; loopback: boolean; device?: DeviceRecord }
  | { ok: false; status: number; error: string };

export async function gateLanRequest(
  lan: LanRuntime,
  req: IncomingMessage,
  pathname: string,
): Promise<LanGateResult> {
  const addr = remoteAddress(req);
  const loopback = isLoopbackAddress(addr);
  const method = req.method ?? 'GET';

  if (!peerAllowed(addr, lan.bindHost)) {
    return { ok: false, status: 403, error: 'peer_not_allowed' };
  }

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (!originAllowedForLan(origin, lan.bindHost, loopback)) {
    return { ok: false, status: 403, error: 'origin_not_allowed' };
  }

  if (loopback) {
    return { ok: true, loopback: true };
  }

  if (isDesktopOnlyPath(pathname, method)) {
    return { ok: false, status: 403, error: 'desktop_only' };
  }

  if (isPublicLanPath(pathname)) {
    if (pathname === '/v1/lan/pair' && !lan.pairLimiter.allow(addr)) {
      return { ok: false, status: 429, error: 'rate_limited' };
    }
    return { ok: true, loopback: false };
  }

  if (!lan.apiLimiter.allow(addr)) {
    return { ok: false, status: 429, error: 'rate_limited' };
  }

  const token = extractBearerToken(req);
  if (!token) {
    return { ok: false, status: 401, error: 'unauthorized' };
  }
  const device = await lan.store.authenticate(token);
  if (!device) {
    return { ok: false, status: 401, error: 'unauthorized' };
  }
  return { ok: true, loopback: false, device };
}

export function applyLanCors(
  req: IncomingMessage,
  res: ServerResponse,
  lan: LanRuntime,
): void {
  const origin = req.headers.origin;
  const loopback = isLoopbackAddress(remoteAddress(req));
  if (typeof origin === 'string' && originAllowedForLan(origin, lan.bindHost, loopback)) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
  } else if (origin === undefined && loopback) {
    res.setHeader('access-control-allow-origin', '*');
  }
  res.setHeader('access-control-allow-methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type, authorization');
}
