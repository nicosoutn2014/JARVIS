import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

export type PackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun' | 'cargo' | 'unknown';

export interface DetectedTestCommand {
  argv: string[];
  /** true when the command is a well-known test entry (pnpm test, vitest, cargo test). */
  known: boolean;
  packageManager: PackageManager;
  reason: string;
}

/**
 * Detect the project's package manager and a safe default test argv.
 * Unknown `package.json` script names are never auto-selected — caller must ask.
 */
export async function detectTestCommand(
  projectRoot: string,
  preferredScript?: string,
): Promise<DetectedTestCommand> {
  if (await exists(path.join(projectRoot, 'Cargo.toml'))) {
    return {
      argv: ['cargo', 'test'],
      known: true,
      packageManager: 'cargo',
      reason: 'Cargo.toml present',
    };
  }

  const pkgPath = path.join(projectRoot, 'package.json');
  if (!(await exists(pkgPath))) {
    return {
      argv: [],
      known: false,
      packageManager: 'unknown',
      reason: 'No package.json or Cargo.toml',
    };
  }

  let scripts: Record<string, string> = {};
  try {
    const raw = await readFile(pkgPath, 'utf8');
    const pkg = JSON.parse(raw) as { scripts?: Record<string, string> };
    scripts = pkg.scripts ?? {};
  } catch {
    return {
      argv: [],
      known: false,
      packageManager: 'unknown',
      reason: 'package.json unreadable',
    };
  }

  const pm = await detectPackageManager(projectRoot);

  if (preferredScript !== undefined) {
    const knownTestNames = new Set(['test', 'test:unit', 'test:ci', 'vitest']);
    const known = knownTestNames.has(preferredScript);
    if (!scripts[preferredScript]) {
      return {
        argv: [],
        known: false,
        packageManager: pm,
        reason: `script "${preferredScript}" not in package.json`,
      };
    }
    return {
      argv: [pm === 'unknown' ? 'npm' : pm, 'run', preferredScript],
      known,
      packageManager: pm,
      reason: known
        ? `known test script "${preferredScript}"`
        : `unknown script "${preferredScript}" — requires explicit approval`,
    };
  }

  // Prefer bare `pnpm test` / `npm test` when the script exists (level-1 in classifyCommand).
  if (scripts['test']) {
    const bin = pm === 'unknown' ? 'npm' : pm;
    return {
      argv: [bin, 'test'],
      known: true,
      packageManager: pm,
      reason: `${bin} test (package.json scripts.test)`,
    };
  }

  if (scripts['test:unit']) {
    const bin = pm === 'unknown' ? 'npm' : pm;
    return {
      argv: [bin, 'run', 'test:unit'],
      known: true,
      packageManager: pm,
      reason: 'scripts.test:unit',
    };
  }

  if (await exists(path.join(projectRoot, 'node_modules', '.bin', 'vitest'))) {
    return {
      argv: ['vitest', 'run'],
      known: true,
      packageManager: pm,
      reason: 'local vitest binary',
    };
  }

  return {
    argv: [],
    known: false,
    packageManager: pm,
    reason: 'No known test command detected — pass argv or script explicitly',
  };
}

async function detectPackageManager(projectRoot: string): Promise<PackageManager> {
  if (await exists(path.join(projectRoot, 'pnpm-lock.yaml'))) return 'pnpm';
  if (await exists(path.join(projectRoot, 'bun.lockb'))) return 'bun';
  if (await exists(path.join(projectRoot, 'yarn.lock'))) return 'yarn';
  if (await exists(path.join(projectRoot, 'package-lock.json'))) return 'npm';
  return 'pnpm'; // monorepo default for this repo family
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}
