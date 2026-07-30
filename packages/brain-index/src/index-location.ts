import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

/**
 * Where the brain index lives.
 *
 * It is deliberately **outside** the project. The index is derived data that
 * Jarvis owns, and writing it into the user's repository means auto-mount
 * silently creates a file in a tree the user may have staged, committed, or
 * mounted read-only. Keeping it in the app's own directory leaves the project
 * exactly as the user left it.
 *
 * The path is always computed from the canonical project root by this function.
 * It must never incorporate model-supplied input: no tool can name an index, and
 * nothing the model says can steer a write here. See the threat model note on
 * T1 for why that distinction matters.
 */

const APP_DIR_NAME = 'Jarvis';

/** Root of Jarvis's per-user data directory. `JARVIS_DATA_DIR` overrides it. */
export function jarvisDataDir(): string {
  const override = process.env['JARVIS_DATA_DIR'];
  if (override !== undefined && override.trim() !== '') return override;

  const home = os.homedir();
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', APP_DIR_NAME);
  }
  const xdg = process.env['XDG_DATA_HOME'];
  if (xdg !== undefined && xdg.trim() !== '') return path.join(xdg, APP_DIR_NAME);
  return path.join(home, '.local', 'share', APP_DIR_NAME);
}

/**
 * A readable slug plus a hash of the full canonical root: the slug makes the
 * directory browsable, the hash keeps two projects with the same folder name
 * from sharing one index.
 */
export function indexKeyForProject(projectRoot: string): string {
  const hash = createHash('sha256').update(projectRoot).digest('hex').slice(0, 12);
  const slug =
    path
      .basename(projectRoot)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'project';
  return `${slug}-${hash}`;
}

export function brainIndexPathFor(projectRoot: string): string {
  return path.join(jarvisDataDir(), 'brain-index', `${indexKeyForProject(projectRoot)}.sqlite`);
}
