import { createServer, type Server } from 'node:http';
import type { Socket } from 'node:net';

export interface CoreServerOptions {
  /** Port to listen on. 0 lets the OS choose (used in tests). */
  port: number;
  /** Interface to bind. Must stay loopback until the LAN gateway (Fase 11) adds auth. */
  host?: string;
}

export interface CoreServer {
  server: Server;
  port: number;
  /** Stops accepting connections and waits for in-flight requests, with a hard deadline. */
  shutdown: (timeoutMs?: number) => Promise<void>;
}

const VERSION = '0.1.0';

export async function startCoreServer(options: CoreServerOptions): Promise<CoreServer> {
  const host = options.host ?? '127.0.0.1';
  const startedAt = Date.now();

  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          version: VERSION,
          uptimeMs: Date.now() - startedAt,
        }),
      );
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });

  // Track open sockets so shutdown can enforce its deadline.
  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, host, () => resolve());
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Core server bound to an unexpected address type');
  }

  return {
    server,
    port: address.port,
    shutdown: async (timeoutMs = 5000) => {
      const closed = new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      const deadline = setTimeout(() => {
        for (const socket of sockets) socket.destroy();
      }, timeoutMs);
      try {
        await closed;
      } finally {
        clearTimeout(deadline);
      }
    },
  };
}
