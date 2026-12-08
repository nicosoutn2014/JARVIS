/**
 * `.jarvis/project.json` — optional pins Jarvis already inferred.
 * Auto-write is merge-only: never overwrite a key the user set, never invent
 * domain/stats, never write `sdd: false`.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface JarvisProjectConfig {
  playbook?: string;
  workflowsDir?: string;
  /** Explicit SDD on/off. Unset → infer from an existing `specs/features/` dir. */
  sdd?: boolean;
  /** Optional domain pack id (e.g. `clicknchef`) for project-scoped orientation. */
  domain?: string;
  /** Project-relative brain root (also read by brain-index discover). */
  brainPath?: string;
}

/** Facts the core may pin. `sdd` is only ever `true` from auto-pin. */
export interface JarvisProjectPin {
  brainPath?: string;
  sdd?: true;
}

export async function readJarvisProjectConfig(
  projectRoot: string,
): Promise<JarvisProjectConfig> {
  const raw = await readRawProjectJson(projectRoot);
  if (!raw || raw === 'invalid') return {};
  const out: JarvisProjectConfig = {};
  if (typeof raw['playbook'] === 'string' && raw['playbook'].trim() !== '') {
    out.playbook = raw['playbook'].trim();
  }
  if (typeof raw['workflowsDir'] === 'string' && raw['workflowsDir'].trim() !== '') {
    out.workflowsDir = raw['workflowsDir'].trim();
  }
  if (typeof raw['sdd'] === 'boolean') out.sdd = raw['sdd'];
  if (typeof raw['domain'] === 'string' && raw['domain'].trim() !== '') {
    out.domain = raw['domain'].trim();
  }
  if (typeof raw['brainPath'] === 'string' && raw['brainPath'].trim() !== '') {
    out.brainPath = raw['brainPath'].trim().replaceAll('\\', '/');
  }
  return out;
}

export async function specsFeaturesDirExists(projectRoot: string): Promise<boolean> {
  try {
    const s = await stat(path.join(projectRoot, 'specs', 'features'));
    return s.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Merge confident pins into `.jarvis/project.json`.
 * Creates the file only when at least one new key is added.
 * Leaves a corrupt file untouched.
 */
export async function pinJarvisProjectConfig(
  projectRoot: string,
  pin: JarvisProjectPin,
): Promise<{ wrote: boolean; added: string[] }> {
  const file = path.join(projectRoot, '.jarvis', 'project.json');
  const loaded = await readRawProjectJson(projectRoot);
  if (loaded === 'invalid') return { wrote: false, added: [] };
  const existing = loaded ?? {};

  const added: string[] = [];
  const next: Record<string, unknown> = { ...existing };

  const brain = pin.brainPath?.trim().replaceAll('\\', '/');
  if (brain && !hasNonEmptyString(existing, 'brainPath')) {
    next['brainPath'] = brain;
    added.push('brainPath');
  }
  if (pin.sdd === true && !Object.prototype.hasOwnProperty.call(existing, 'sdd')) {
    next['sdd'] = true;
    added.push('sdd');
  }

  if (added.length === 0) return { wrote: false, added: [] };

  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return { wrote: true, added };
}

async function readRawProjectJson(
  projectRoot: string,
): Promise<Record<string, unknown> | undefined | 'invalid'> {
  const file = path.join(projectRoot, '.jarvis', 'project.json');
  try {
    const raw = await readFile(file, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return 'invalid';
    }
    return parsed as Record<string, unknown>;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return undefined;
    return 'invalid';
  }
}

function hasNonEmptyString(obj: Record<string, unknown>, key: string): boolean {
  const v = obj[key];
  return typeof v === 'string' && v.trim() !== '';
}
