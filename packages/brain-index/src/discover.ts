import { access, readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { BrainCandidateSchema, type BrainCandidate } from '@jarvis/contracts';
import { shouldIgnoreDir } from '@jarvis/project-sandbox';

export interface DiscoverOptions {
  /** Max directories to walk when looking for .obsidian / dense markdown. */
  maxDirs?: number;
  signal?: AbortSignal;
}

/**
 * Find likely Obsidian / Markdown brain roots inside a project.
 * Never assumes a single folder name — returns ranked candidates for user confirm.
 */
export async function discoverBrainCandidates(
  projectRoot: string,
  options: DiscoverOptions = {},
): Promise<BrainCandidate[]> {
  const maxDirs = options.maxDirs ?? 400;
  const byPath = new Map<string, BrainCandidate>();

  // Optional explicit config
  const configPath = path.join(projectRoot, '.jarvis', 'project.json');
  try {
    const raw = await readFile(configPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === 'object' && 'brainPath' in parsed) {
      const configured = Reflect.get(parsed, 'brainPath');
      if (typeof configured === 'string') {
        const rel = toRel(configured);
        if (rel && (await isDir(path.join(projectRoot, rel)))) {
          upsert(byPath, {
            path: rel,
            reason: 'jarvis_config',
            score: 100,
            hasObsidian: await hasObsidian(path.join(projectRoot, rel)),
          });
        }
      }
    }
  } catch {
    // no config is fine
  }

  // Conventional brain/ at project root
  if (await isDir(path.join(projectRoot, 'brain'))) {
    upsert(byPath, {
      path: 'brain',
      reason: 'brain_dirname',
      score: 80,
      hasObsidian: await hasObsidian(path.join(projectRoot, 'brain')),
      noteCount: await countMarkdown(path.join(projectRoot, 'brain'), options.signal),
    });
  }

  let visited = 0;
  const queue: string[] = [projectRoot];
  while (queue.length > 0 && visited < maxDirs) {
    if (options.signal?.aborted) break;
    const dir = queue.shift()!;
    visited += 1;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    const hasDotObsidian = entries.some((e) => e.isDirectory() && e.name === '.obsidian');
    if (hasDotObsidian) {
      const rel = path.relative(projectRoot, dir) || '.';
      const noteCount = await countMarkdown(dir, options.signal);
      upsert(byPath, {
        path: toRel(rel) || '.',
        reason: 'obsidian',
        score: 90 + Math.min(noteCount, 20),
        hasObsidian: true,
        noteCount,
      });
    }

    let mdHere = 0;
    for (const ent of entries) {
      if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) mdHere += 1;
    }
    if (mdHere >= 5 && !hasDotObsidian) {
      const rel = path.relative(projectRoot, dir) || '.';
      upsert(byPath, {
        path: toRel(rel) || '.',
        reason: 'markdown_dense',
        score: 40 + Math.min(mdHere, 30),
        hasObsidian: false,
        noteCount: mdHere,
      });
    }

    for (const ent of entries) {
      if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
      if (shouldIgnoreDir(ent.name) || ent.name === '.obsidian') continue;
      const child = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) {
        try {
          const target = await realpath(child);
          const rootReal = await realpath(projectRoot);
          if (!target.startsWith(rootReal + path.sep) && target !== rootReal) continue;
          const st = await stat(target);
          if (st.isDirectory()) queue.push(target);
        } catch {
          continue;
        }
      } else {
        queue.push(child);
      }
    }
  }

  return [...byPath.values()]
    .map((c) => BrainCandidateSchema.parse(c))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
}

function upsert(map: Map<string, BrainCandidate>, next: BrainCandidate): void {
  const prev = map.get(next.path);
  if (!prev || next.score > prev.score) map.set(next.path, next);
}

function toRel(p: string): string {
  return p.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/$/, '');
}

async function isDir(p: string): Promise<boolean> {
  try {
    const st = await stat(p);
    return st.isDirectory();
  } catch {
    return false;
  }
}

async function hasObsidian(dir: string): Promise<boolean> {
  try {
    await access(path.join(dir, '.obsidian'));
    return true;
  } catch {
    return false;
  }
}

async function countMarkdown(dir: string, signal?: AbortSignal): Promise<number> {
  let count = 0;
  const queue = [dir];
  let steps = 0;
  while (queue.length > 0 && steps < 200) {
    if (signal?.aborted) break;
    steps += 1;
    const cur = queue.shift()!;
    let entries;
    try {
      entries = await readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) count += 1;
      else if (ent.isDirectory() && !shouldIgnoreDir(ent.name) && ent.name !== '.obsidian') {
        queue.push(path.join(cur, ent.name));
      }
    }
  }
  return count;
}

/**
 * Pick the brain to mount automatically when a project is opened.
 *
 * The product behaviour is: if the project has a brain, mount it without
 * asking; if it does not, carry on silently. So this returns a candidate only
 * when the signal is unambiguous — an explicit `.jarvis/project.json` setting,
 * an `.obsidian` directory, or a conventional `brain/` folder — and only when
 * one candidate clearly leads. A tie between equally plausible roots is
 * genuinely the user's call, so it returns `undefined` and the UI asks.
 *
 * `markdown_dense` never auto-mounts: "this folder has a lot of Markdown" is a
 * guess, and guessing wrong means indexing the wrong tree.
 */
export function pickAutoMountBrain(
  candidates: readonly BrainCandidate[],
): BrainCandidate | undefined {
  const confident = candidates.filter(
    (c) => c.reason === 'jarvis_config' || c.reason === 'obsidian' || c.reason === 'brain_dirname',
  );
  if (confident.length === 0) return undefined;

  const sorted = [...confident].sort((a, b) => b.score - a.score);
  const top = sorted[0]!;
  // An explicit configuration always wins outright.
  if (top.reason === 'jarvis_config') return top;

  const runnerUp = sorted[1];
  if (runnerUp !== undefined && top.score - runnerUp.score < 10) return undefined;
  return top;
}
