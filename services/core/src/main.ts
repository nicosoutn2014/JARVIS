import { startCoreServer } from './server.js';
import { announceExperimentalDeps } from './warnings.js';

const DEFAULT_PORT = 4820;
/** node:sqlite (brain index) needs Node 22+; the repo targets 24. */
const MIN_NODE_MAJOR = 22;

async function main(): Promise<void> {
  const major = Number(process.versions.node.split('.')[0]);
  if (Number.isInteger(major) && major < MIN_NODE_MAJOR) {
    throw new Error(
      `Jarvis Core needs Node ${String(MIN_NODE_MAJOR)}+ for node:sqlite, got ${process.versions.node}`,
    );
  }

  const port = Number(process.env['JARVIS_CORE_PORT'] ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid JARVIS_CORE_PORT: ${process.env['JARVIS_CORE_PORT']}`);
  }

  announceExperimentalDeps();

  const core = await startCoreServer({
    port,
    ...(process.env['JARVIS_CORE_HOST'] !== undefined
      ? { host: process.env['JARVIS_CORE_HOST'] }
      : {}),
  });
  const displayHost = core.host === '0.0.0.0' ? '127.0.0.1' : core.host;
  console.log(`[core] listening on http://${displayHost}:${core.port}`);
  if (core.host !== '127.0.0.1' && core.host !== '::1') {
    console.log(`[core] mobile client: ${core.lan.mobileBaseUrl(core.port)}`);
    console.log(
      '[core] LAN bind active — pair phones from Desktop → Devices. Firewall: allow TCP on this port for private interfaces only.',
    );
  }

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
