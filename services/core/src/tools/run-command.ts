import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { classifyCommand, isHardDeniedCommand } from '@jarvis/permissions';
import { resolveContainedFile } from '@jarvis/project-sandbox';
import type { RegisteredTool } from './types.js';

export const RunCommandInputSchema = z.object({
  argv: z.array(z.string().min(1)).min(1).max(64),
  timeoutMs: z.number().int().positive().max(300_000).default(60_000),
});

export const RunCommandOutputSchema = z.object({
  argv: z.array(z.string()),
  exitCode: z.number().int().nullable(),
  signal: z.string().nullable(),
  stdout: z.string(),
  stderr: z.string(),
  truncated: z.boolean(),
  durationMs: z.number().nonnegative(),
});

export const runCommandDeclaration: ToolDeclaration = {
  name: 'run_command',
  description:
    'Run an allowlisted command as an argv vector (no shell) with cwd locked to the project. Requires user approval.',
  requiredLevel: 1,
  reversible: true,
  timeoutMs: 120_000,
  maxOutputBytes: 256_000,
};

const MAX_OUTPUT = 200_000;

/**
 * Re-validate at execution time, independently of the permission evaluation.
 * Arguments are not path-filtered here: the command runs with cwd locked to the
 * project and no shell, and what an allowlisted binary may read is bounded by
 * its own tier, not by argument shape.
 */
function assertSafeArgv(argv: string[]): void {
  const denied = isHardDeniedCommand(argv);
  if (denied) throw new Error(denied);
  const classified = classifyCommand(argv);
  if (classified.tier === 4) {
    throw new Error(classified.reason ?? 'Command denied');
  }
}

const PREVIEW_BODY_LIMIT = 4_000;

/**
 * Build the approval preview for run_command. For interpreters and package
 * scripts the argv alone tells the user nothing about what will run, so the
 * script body (or the package.json script line) is included. Without this the
 * user is approving an opaque action.
 */
export async function previewRunCommand(rootPath: string, argv: string[]): Promise<string> {
  const header = `$ ${argv.join(' ')}\ncwd: ${rootPath}`;
  const bin = argv[0] ?? '';
  const args = argv.slice(1);

  const readInside = async (relPath: string): Promise<string | undefined> => {
    try {
      const abs = await resolveContainedFile(rootPath, relPath);
      const raw = await readFile(abs, 'utf8');
      return raw.length > PREVIEW_BODY_LIMIT
        ? raw.slice(0, PREVIEW_BODY_LIMIT) + '\n…[truncated]'
        : raw;
    } catch {
      return undefined;
    }
  };

  if (bin.endsWith('node') || bin === 'python' || bin === 'python3' || bin.endsWith('python3')) {
    const scriptArg = args.find((a) => !a.startsWith('-'));
    if (scriptArg !== undefined) {
      const body = await readInside(scriptArg);
      return body === undefined
        ? `${header}\n\n[could not read ${scriptArg} to preview it]`
        : `${header}\n\nWill execute ${scriptArg}:\n${body}`;
    }
  }

  if (
    ['pnpm', 'npm', 'yarn', 'bun'].includes(bin) &&
    (args[0] === 'run' || args[0] === 'run-script')
  ) {
    const scriptName = args[1];
    const pkgRaw = await readInside('package.json');
    if (scriptName !== undefined && pkgRaw !== undefined) {
      try {
        const pkg = JSON.parse(pkgRaw) as { scripts?: Record<string, string> };
        const line = pkg.scripts?.[scriptName];
        if (line !== undefined) {
          return `${header}\n\npackage.json script "${scriptName}":\n${line}`;
        }
        return `${header}\n\n[script "${scriptName}" is not defined in package.json]`;
      } catch {
        return `${header}\n\n[package.json could not be parsed]`;
      }
    }
  }

  return header;
}

export const runCommandTool: RegisteredTool<
  typeof RunCommandInputSchema,
  typeof RunCommandOutputSchema
> = {
  declaration: runCommandDeclaration,
  inputSchema: RunCommandInputSchema,
  outputSchema: RunCommandOutputSchema,
  async execute(input, ctx) {
    assertSafeArgv(input.argv);
    const classified = classifyCommand(input.argv);
    if (classified.tier === 4) {
      throw new Error(classified.reason ?? 'Command denied');
    }

    const cwd = ctx.project.rootPath;
    const bin = input.argv[0]!;
    // Resolve bare binaries via PATH; reject path escape for relative binaries.
    if (bin.includes('/') || bin.includes('\\')) {
      const resolved = path.resolve(cwd, bin);
      if (!resolved.startsWith(cwd + path.sep) && resolved !== cwd) {
        throw new Error('Executable path escapes the project root');
      }
    }

    const started = Date.now();
    return await new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      let truncated = false;
      let settled = false;

      const child = spawn(input.argv[0]!, input.argv.slice(1), {
        cwd,
        env: {
          PATH: process.env['PATH'] ?? '',
          HOME: process.env['HOME'] ?? '',
          LANG: process.env['LANG'] ?? 'en_US.UTF-8',
          // Do not pass secrets from the parent beyond PATH/HOME.
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        // Separate process group so we can kill the tree.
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
      ctx.signal.addEventListener('abort', onAbort);

      const timer = setTimeout(() => {
        killTree();
        if (!settled) {
          settled = true;
          ctx.signal.removeEventListener('abort', onAbort);
          reject(new Error('timeout'));
        }
      }, input.timeoutMs);

      const append = (which: 'out' | 'err', chunk: Buffer): void => {
        const s = chunk.toString('utf8');
        if (which === 'out') {
          if (stdout.length < MAX_OUTPUT) stdout += s.slice(0, MAX_OUTPUT - stdout.length);
          else truncated = true;
        } else {
          if (stderr.length < MAX_OUTPUT) stderr += s.slice(0, MAX_OUTPUT - stderr.length);
          else truncated = true;
        }
        if (stdout.length + stderr.length >= MAX_OUTPUT * 2) truncated = true;
      };

      child.stdout?.on('data', (c: Buffer) => append('out', c));
      child.stderr?.on('data', (c: Buffer) => append('err', c));

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ctx.signal.removeEventListener('abort', onAbort);
        reject(err);
      });

      child.on('close', (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ctx.signal.removeEventListener('abort', onAbort);
        if (ctx.signal.aborted) {
          reject(new Error('cancelled'));
          return;
        }
        resolve({
          argv: input.argv,
          exitCode: code,
          signal: signal,
          stdout,
          stderr,
          truncated,
          durationMs: Date.now() - started,
        });
      });
    });
  },
};
