import { access, mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { jarvisDataDir } from '@jarvis/brain-index';

const MAX_RECENTS = 12;
const IGNORE_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  'Library',
  'Applications',
  '.Trash',
  'Caches',
  'cache',
  'dist',
  'build',
  '.next',
  'target',
]);

export interface ProjectRecent {
  rootPath: string;
  displayName: string;
  selectedAt: string;
}

export interface BrowseEntry {
  name: string;
  path: string;
  type: 'dir';
}

export interface FindProjectHit {
  displayName: string;
  rootPath: string;
  score: number;
}

function recentsPath(): string {
  return path.join(jarvisDataDir(), 'projects', 'recents.json');
}

/** Roots where Jarvis may list / search for projects. */
export async function projectSearchRoots(): Promise<string[]> {
  const home = os.homedir();
  const fromEnv = (process.env['JARVIS_PROJECT_ROOTS'] ?? '')
    .split(path.delimiter)
    .map((p) => p.trim())
    .filter((p) => p !== '');
  // When explicitly configured, search only those roots (faster + testable).
  const candidates =
    fromEnv.length > 0
      ? fromEnv
      : [
          home,
          path.join(home, 'Laburo'),
          path.join(home, 'Projects'),
          path.join(home, 'Developer'),
          path.join(home, 'Documents'),
          path.join(home, 'Desktop'),
          path.join(home, 'code'),
          path.join(home, 'src'),
        ];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    try {
      const resolved = await realpath(c);
      if (seen.has(resolved)) continue;
      const st = await stat(resolved);
      if (!st.isDirectory()) continue;
      if (!(await isAllowedBrowsePath(resolved))) continue;
      seen.add(resolved);
      out.push(resolved);
    } catch {
      // missing optional root
    }
  }
  return out;
}

export async function isAllowedBrowsePath(candidate: string): Promise<boolean> {
  let resolved: string;
  try {
    resolved = await realpath(candidate);
  } catch {
    return false;
  }
  const fromEnv = (process.env['JARVIS_PROJECT_ROOTS'] ?? '')
    .split(path.delimiter)
    .map((p) => p.trim())
    .filter(Boolean);
  const home = await realpath(os.homedir()).catch(() => os.homedir());
  const allowed = fromEnv.length > 0 ? fromEnv : [home, ...fromEnv];
  for (const root of allowed) {
    let rootReal: string;
    try {
      rootReal = await realpath(root);
    } catch {
      continue;
    }
    if (resolved === rootReal || resolved.startsWith(rootReal + path.sep)) return true;
  }
  return false;
}

export async function browseProjectDir(userPath: string): Promise<{
  path: string;
  parent: string | null;
  entries: BrowseEntry[];
}> {
  const resolved = await realpath(userPath);
  if (!(await isAllowedBrowsePath(resolved))) {
    throw Object.assign(new Error('Path is outside allowed project roots'), { code: 'forbidden' });
  }
  const st = await stat(resolved);
  if (!st.isDirectory()) {
    throw Object.assign(new Error('Not a directory'), { code: 'not_directory' });
  }
  const names = await readdir(resolved);
  const entries: BrowseEntry[] = [];
  for (const name of names.sort((a, b) => a.localeCompare(b))) {
    if (name.startsWith('.') || IGNORE_DIR_NAMES.has(name)) continue;
    const abs = path.join(resolved, name);
    try {
      const child = await stat(abs);
      if (!child.isDirectory()) continue;
      if (!(await isAllowedBrowsePath(abs))) continue;
      entries.push({ name, path: abs, type: 'dir' });
    } catch {
      // skip
    }
  }
  const home = await realpath(os.homedir()).catch(() => os.homedir());
  const parentDir = path.dirname(resolved);
  let parent: string | null = null;
  if (resolved !== home && parentDir !== resolved) {
    try {
      const parentReal = await realpath(parentDir);
      if (await isAllowedBrowsePath(parentReal)) parent = parentReal;
    } catch {
      parent = null;
    }
  }
  return { path: resolved, parent, entries };
}

export async function loadProjectRecents(): Promise<ProjectRecent[]> {
  try {
    const raw = await readFile(recentsPath(), 'utf8');
    const parsed = JSON.parse(raw) as { recents?: ProjectRecent[] };
    const list = Array.isArray(parsed.recents) ? parsed.recents : [];
    return list.filter(
      (r) =>
        typeof r?.rootPath === 'string' &&
        typeof r.displayName === 'string' &&
        typeof r.selectedAt === 'string',
    );
  } catch {
    return [];
  }
}

export async function rememberProjectRecent(rootPath: string, displayName: string): Promise<void> {
  const dir = path.dirname(recentsPath());
  await mkdir(dir, { recursive: true });
  const prev = await loadProjectRecents();
  const next: ProjectRecent[] = [
    { rootPath, displayName, selectedAt: new Date().toISOString() },
    ...prev.filter((r) => r.rootPath !== rootPath),
  ].slice(0, MAX_RECENTS);
  await writeFile(recentsPath(), JSON.stringify({ recents: next }, null, 2), 'utf8');
}

/**
 * Case-insensitive basename search under project roots (depth-limited).
 */
export async function findProjectsByName(
  query: string,
  options: { maxDepth?: number; limit?: number; signal?: AbortSignal } = {},
): Promise<FindProjectHit[]> {
  const q = query.trim().toLowerCase();
  if (q.length < 1) return [];
  const maxDepth = options.maxDepth ?? 4;
  const limit = options.limit ?? 20;
  const roots = await projectSearchRoots();
  const hits: FindProjectHit[] = [];
  const seen = new Set<string>();

  async function walk(dir: string, depth: number): Promise<void> {
    if (hits.length >= limit) return;
    if (options.signal?.aborted) return;
    if (depth > maxDepth) return;
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (hits.length >= limit) return;
      if (options.signal?.aborted) return;
      if (name.startsWith('.') || IGNORE_DIR_NAMES.has(name)) continue;
      const abs = path.join(dir, name);
      let st;
      try {
        st = await stat(abs);
      } catch {
        continue;
      }
      if (!st.isDirectory()) continue;
      if (!(await isAllowedBrowsePath(abs))) continue;

      const base = name.toLowerCase();
      let score = 0;
      if (base === q) score = 100;
      else if (base.startsWith(q)) score = 80;
      else if (base.includes(q)) score = 50;
      if (score > 0 && !seen.has(abs)) {
        // Prefer folders that look like projects.
        try {
          await access(path.join(abs, 'package.json'));
          score += 10;
        } catch {
          try {
            await access(path.join(abs, '.git'));
            score += 5;
          } catch {
            // plain folder
          }
        }
        seen.add(abs);
        hits.push({ displayName: name, rootPath: abs, score });
      }
      if (depth < maxDepth) await walk(abs, depth + 1);
    }
  }

  for (const root of roots) {
    await walk(root, 0);
  }
  hits.sort((a, b) => b.score - a.score || a.displayName.localeCompare(b.displayName));
  return hits.slice(0, limit);
}
