import { startCoreServer } from './server.js';

const DEFAULT_PORT = 4820;

async function main(): Promise<void> {
  const port = Number(process.env['JARVIS_CORE_PORT'] ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid JARVIS_CORE_PORT: ${process.env['JARVIS_CORE_PORT']}`);
  }

  const core = await startCoreServer({ port });
  console.log(`[core] listening on http://127.0.0.1:${core.port}`);

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[core] received ${signal}, shutting down`);
    core
      .shutdown()
      .then(() => process.exit(0))
      .catch((err: unknown) => {
        console.error('[core] shutdown failed', err);
        process.exit(1);
      });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  console.error('[core] fatal', err);
  process.exit(1);
});
