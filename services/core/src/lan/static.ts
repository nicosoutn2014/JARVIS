import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

function mobileRoots(): string[] {
  const roots: string[] = [];
  // Explicit override always wins (custom / Vite builds).
  if (process.env['JARVIS_MOBILE_WEB_DIR']) {
    roots.push(process.env['JARVIS_MOBILE_WEB_DIR']);
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  // Source-of-truth shell shipped with core — prefer over a stale mobile-web/dist copy.
  roots.push(path.resolve(here, '../../public/mobile'));
  roots.push(path.resolve(here, '../../../../apps/mobile-web/dist'));
  return roots;
}

export function resolveMobileFile(urlPath: string): string | undefined {
  const rel = urlPath === '/m' || urlPath === '/m/' ? 'index.html' : urlPath.replace(/^\/m\/?/, '');
  if (rel.includes('..') || path.isAbsolute(rel)) return undefined;
  for (const root of mobileRoots()) {
    const candidate = path.join(root, rel || 'index.html');
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    // SPA fallback
    const index = path.join(root, 'index.html');
    if (existsSync(index) && (rel === '' || !rel.includes('.'))) return index;
  }
  return undefined;
}

export function tryServeMobile(req: IncomingMessage, res: ServerResponse, pathname: string): boolean {
  if (pathname !== '/m' && !pathname.startsWith('/m/')) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    res.end();
    return true;
  }
  const file = resolveMobileFile(pathname);
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Mobile client not found. Build apps/mobile-web or use the bundled shell.');
    return true;
  }
  const ext = path.extname(file);
  res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream' });
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  createReadStream(file).pipe(res);
  return true;
}
