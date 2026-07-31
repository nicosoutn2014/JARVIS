import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { isHardDeniedCommand } from '@jarvis/permissions';
import { redactLogs } from './redact-logs.js';

const MAX_LOG_CHARS = 100_000;

export interface ManagedService {
  id: string;
  argv: string[];
  cwd: string;
  pid: number;
  startedAt: string;
  status: 'running' | 'exited' | 'killed';
  exitCode: number | null;
  signal: string | null;
  /** Redacted ring buffer — session only, not long-term memory. */
  logs: string;
}

/**
 * Tracks long-running project processes for the active session.
 * Cleared (and killed) on project change / core shutdown.
 */
export class ServiceManager {
  private readonly services = new Map<string, { meta: ManagedService; child: ChildProcess }>();

  list(): ManagedService[] {
    return [...this.services.values()].map((s) => ({ ...s.meta, logs: s.meta.logs.slice(-8_000) }));
  }

  get(id: string): ManagedService | undefined {
    const s = this.services.get(id);
    return s ? { ...s.meta } : undefined;
  }

  start(options: { argv: readonly string[]; cwd: string }): ManagedService {
    const argv = [...options.argv];
    const denied = isHardDeniedCommand(argv);
    if (denied) throw new Error(denied);

    const bin = argv[0]!;
    if (bin.includes('/') || bin.includes('\\')) {
      const resolved = path.resolve(options.cwd, bin);
      if (!resolved.startsWith(options.cwd + path.sep) && resolved !== options.cwd) {
        throw new Error('Executable path escapes the project root');
      }
    }

    const id = randomUUID();
    const startedAt = new Date().toISOString();
    const child = spawn(argv[0]!, argv.slice(1), {
      cwd: options.cwd,
      env: {
        PATH: process.env['PATH'] ?? '',
        HOME: process.env['HOME'] ?? '',
        LANG: process.env['LANG'] ?? 'en_US.UTF-8',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
      shell: false,
    });

    if (child.pid === undefined) {
      throw new Error('Failed to start service (no pid)');
    }

    const meta: ManagedService = {
      id,
      argv,
      cwd: options.cwd,
      pid: child.pid,
      startedAt,
      status: 'running',
      exitCode: null,
      signal: null,
      logs: '',
    };

    const append = (chunk: Buffer): void => {
      const redacted = redactLogs(chunk.toString('utf8')).text;
      meta.logs += redacted;
      if (meta.logs.length > MAX_LOG_CHARS) {
        meta.logs = meta.logs.slice(-MAX_LOG_CHARS);
      }
    };

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('close', (code, signal) => {
      meta.status = meta.status === 'killed' ? 'killed' : 'exited';
      meta.exitCode = code;
      meta.signal = signal;
    });

    this.services.set(id, { meta, child });
    return { ...meta };
  }

  stop(id: string): ManagedService | undefined {
    const entry = this.services.get(id);
    if (!entry) return undefined;
    entry.meta.status = 'killed';
    this.killTree(entry.child);
    return { ...entry.meta };
  }

  readLogs(id: string, maxChars = 16_000): { service: ManagedService; logs: string } | undefined {
    const entry = this.services.get(id);
    if (!entry) return undefined;
    return {
      service: { ...entry.meta },
      logs: entry.meta.logs.slice(-maxChars),
    };
  }

  /** Kill every tracked process. Call on project change / shutdown. */
  shutdownAll(): void {
    for (const { child, meta } of this.services.values()) {
      meta.status = 'killed';
      this.killTree(child);
    }
    this.services.clear();
  }

  private killTree(child: ChildProcess): void {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    }
    setTimeout(() => {
      if (child.pid === undefined || child.exitCode !== null) return;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          /* ignore */
        }
      }
    }, 2_000).unref?.();
  }
}
