import { spawn } from 'node:child_process';
import path from 'node:path';
import { isHardDeniedCommand } from '@jarvis/permissions';
import { redactLogs } from './redact-logs.js';

export interface SpawnArgvResult {
  argv: string[];
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  redacted: boolean;
  durationMs: number;
}

const DEFAULT_MAX_OUTPUT = 200_000;

/**
 * Spawn an argv vector with cwd locked to the project. No shell. Env is minimal.
 * Output is secret-redacted before return.
 */
export async function spawnArgv(options: {
  argv: readonly string[];
  cwd: string;
  timeoutMs: number;
  signal: AbortSignal;
  maxOutput?: number;
  env?: Record<string, string>;
}): Promise<SpawnArgvResult> {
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

  const maxOutput = options.maxOutput ?? DEFAULT_MAX_OUTPUT;
  const started = Date.now();

  return await new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let settled = false;

    const child = spawn(argv[0]!, argv.slice(1), {
      cwd: options.cwd,
      env: {
        PATH: process.env['PATH'] ?? '',
        HOME: process.env['HOME'] ?? '',
        LANG: process.env['LANG'] ?? 'en_US.UTF-8',
        ...options.env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
      shell: false,
    });

    const killTree = (): void => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          /* ignore */
        }
      }
    };

    const onAbort = (): void => {
      killTree();
    };
    options.signal.addEventListener('abort', onAbort);

    const timer = setTimeout(() => {
      killTree();
      if (!settled) {
        settled = true;
        options.signal.removeEventListener('abort', onAbort);
        reject(new Error('timeout'));
      }
    }, options.timeoutMs);

    const append = (which: 'out' | 'err', chunk: Buffer): void => {
      const s = chunk.toString('utf8');
      if (which === 'out') {
        if (stdout.length < maxOutput) stdout += s.slice(0, maxOutput - stdout.length);
        else truncated = true;
      } else {
        if (stderr.length < maxOutput) stderr += s.slice(0, maxOutput - stderr.length);
        else truncated = true;
      }
    };

    child.stdout?.on('data', (c: Buffer) => append('out', c));
    child.stderr?.on('data', (c: Buffer) => append('err', c));

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal.removeEventListener('abort', onAbort);
      reject(err);
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal.removeEventListener('abort', onAbort);
      if (options.signal.aborted) {
        reject(new Error('cancelled'));
        return;
      }
      const out = redactLogs(stdout);
      const err = redactLogs(stderr);
      resolve({
        argv,
        exitCode: code,
        signal,
        stdout: out.text,
        stderr: err.text,
        truncated,
        redacted: out.count > 0 || err.count > 0,
        durationMs: Date.now() - started,
      });
    });
  });
}

export function formatCommandPreview(argv: readonly string[], cwd: string): string {
  return `$ ${argv.join(' ')}\ncwd: ${cwd}`;
}
