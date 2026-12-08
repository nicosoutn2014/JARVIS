/**
 * Reserve a specs/features/{TYPE}-{XXX}-slug/ folder before the Spec agent runs.
 * Avoids Spec needing mkdir / failing write_patch on missing parents.
 */
import { mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { canonicalizeRoot, resolveCreatableContainedPath } from '@jarvis/project-sandbox';
import { readJarvisProjectConfig, specsFeaturesDirExists } from './project-config.js';

async function ensureDir(abs: string): Promise<boolean> {
  try {
    const s = await stat(abs);
    if (s.isDirectory()) return false;
    throw new Error('spec_folder_blocked: path exists and is not a directory');
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') throw err;
  }
  await mkdir(abs, { recursive: true });
  return true;
}

export const SPEC_TYPES = ['FEAT', 'FIX', 'HFX', 'REF', 'CHORE', 'DOCS', 'TEST'] as const;
export type SpecType = (typeof SPEC_TYPES)[number];

const TYPE_SET = new Set<string>(SPEC_TYPES);
const ID_RE = /\b((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-(\d{3,}))\b/i;
const FOLDER_IN_TEXT_RE =
  /\bspecs\/features\/((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d{3,}-[a-z0-9][a-z0-9_-]{0,60})\b/i;
const DIR_NAME_RE = /^(FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-(\d{3,})(?:-|$)/i;

export interface ReservedSpecFolder {
  id: string;
  type: SpecType;
  number: number;
  slug: string;
  /** Project-relative folder, always under specs/features/. */
  folderRel: string;
  created: boolean;
  /** Short block to append to the specialist brief. */
  brief: string;
}

function normalizeType(raw: string): SpecType {
  const up = raw.toUpperCase();
  return (TYPE_SET.has(up) ? up : 'FEAT') as SpecType;
}

export function inferSpecType(text: string): SpecType {
  const m = text.match(/\b(FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)\b/i);
  if (m?.[1]) return normalizeType(m[1]);
  if (/\b(bug|fix|hotfix|regres)/i.test(text)) return 'FIX';
  if (/\b(refactor|cleanup)\b/i.test(text)) return 'REF';
  if (/\b(docs?|readme|documentation)\b/i.test(text)) return 'DOCS';
  if (/\b(chore|deps|dependency)\b/i.test(text)) return 'CHORE';
  if (/\b(test|spec only|coverage)\b/i.test(text)) return 'TEST';
  return 'FEAT';
}

const NUDGE_NOISE_RE =
  /you must call the tool delegate[\s\S]{0,500}|offering a handoff or saying[\s\S]{0,240}|do not claim a specialist is already working[\s\S]{0,240}/gi;

/** True when text is an orchestrator nudge, not a user goal. */
export function looksLikeOrchestratorNudge(text: string): boolean {
  const t = text.toLowerCase();
  return (
    t.includes('you must call the tool delegate') ||
    t.includes('do not claim a specialist is already working') ||
    (t.includes('offering a handoff') && t.includes('jobid'))
  );
}

/** Turn a free-text goal into a short filesystem slug. */
export function slugifySpecGoal(text: string): string {
  const cleaned = text
    .replace(NUDGE_NOISE_RE, ' ')
    .replace(ID_RE, ' ')
    .replace(FOLDER_IN_TEXT_RE, ' ')
    .replace(/\b(FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)\b/gi, ' ')
    .replace(/\b(create|write|add|make|sdd|spec|feature|for|the|a|an|please|quiero|agregar|crear)\b/gi, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  const slug = cleaned.slice(0, 48).replace(/-+$/g, '');
  if (slug.startsWith('you-must-call') || slug.startsWith('must-call-the-tool')) {
    return 'change';
  }
  return slug.length >= 2 ? slug : 'change';
}

/** SDD layout is opt-in: explicit `.jarvis/project.json` `sdd`, else `specs/features/` exists. */
export async function projectUsesSdd(rootPath: string): Promise<boolean> {
  const cfg = await readJarvisProjectConfig(rootPath);
  if (cfg.sdd === true) return true;
  if (cfg.sdd === false) return false;
  return specsFeaturesDirExists(rootPath);
}

export const NON_SDD_SPEC_BRIEF =
  'This workspace is not an SDD project (no specs/features layout). ' +
  'Do not create specs/features/{FEAT,FIX,TEST,…} folders. ' +
  'If the user asked for a written spec, write a short note only where they asked, ' +
  'or report that this repo does not use SDD.';

async function findFolderForTypeAndSlug(
  featuresAbs: string,
  type: SpecType,
  slug: string,
): Promise<{ name: string; number: number } | undefined> {
  if (slug.length < 4 || slug === 'change') return undefined;
  const names = await readdir(featuresAbs).catch(() => [] as string[]);
  let best: { name: string; number: number } | undefined;
  const want = slug.toLowerCase();
  for (const name of names) {
    const m = name.match(DIR_NAME_RE);
    if (!m?.[1] || !m[2]) continue;
    if (normalizeType(m[1]) !== type) continue;
    const rest = name.slice(name.indexOf('-', m[1].length + 1) + 1).toLowerCase();
    if (rest !== want) continue;
    const number = Number.parseInt(m[2], 10);
    if (!Number.isFinite(number)) continue;
    if (!best || number > best.number) best = { name, number };
  }
  return best;
}

export function padSpecNumber(n: number): string {
  return String(n).padStart(3, '0');
}

export async function nextSpecNumber(featuresDir: string, type: SpecType): Promise<number> {
  let max = 0;
  let entries: string[] = [];
  try {
    entries = await readdir(featuresDir);
  } catch {
    return 1;
  }
  for (const name of entries) {
    const m = name.match(DIR_NAME_RE);
    if (!m?.[1] || !m[2]) continue;
    if (normalizeType(m[1]) !== type) continue;
    const n = Number.parseInt(m[2], 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max + 1;
}

function buildBrief(reserved: Omit<ReservedSpecFolder, 'brief'>): string {
  const resume = reserved.created
    ? '- Create/fill 01–04 (or 00–04 if this project uses 00-Context) from specs/features/_template/ (and update specs/features/README.md).'
    : '- Resume this existing folder (retry / continue). Do not create a new FEAT/FIX id. Fill or finish 01–04 here.';
  return [
    `Reserved spec folder (write only here; do not mkdir or run shell mkdir):`,
    `- id: ${reserved.id}`,
    `- folder: ${reserved.folderRel}/`,
    resume,
    `- In 00-Context.md or 01-Context.md, include the metadata line exactly: Author: JARVIS`,
    `- Prefer write_patch create=true under that folder. Do not invent a different FEAT id.`,
  ].join('\n');
}

/**
 * Ensure a feature-spec folder exists under specs/features/.
 * No-op (undefined) when the project is not SDD. Reuses an id/path or the
 * same type+slug so a failed job retry continues instead of minting FEAT-00N+1.
 */
export async function reserveSpecFeatureFolder(options: {
  rootPath: string;
  goal: string;
  context?: string;
}): Promise<ReservedSpecFolder | undefined> {
  const root = await canonicalizeRoot(options.rootPath);
  if (!(await projectUsesSdd(root))) return undefined;

  const blob = `${options.goal}\n${options.context ?? ''}`;

  const featuresRel = path.join('specs', 'features');
  const featuresAbs = await resolveCreatableContainedPath(root, featuresRel);
  await ensureDir(featuresAbs);

  const pathHit = blob.match(FOLDER_IN_TEXT_RE);
  if (pathHit?.[1]) {
    const folderName = pathHit[1];
    const idMatch = folderName.match(DIR_NAME_RE);
    const type = normalizeType(idMatch?.[1] ?? 'FEAT');
    const number = Number.parseInt(idMatch?.[2] ?? '0', 10) || 0;
    const id = `${type}-${padSpecNumber(number)}`;
    const slug = folderName.slice(folderName.indexOf('-', type.length + 1) + 1) || 'change';
    const folderRel = path.join(featuresRel, folderName).replace(/\\/g, '/');
    const abs = await resolveCreatableContainedPath(root, folderRel);
    const created = await ensureDir(abs);
    const base = {
      id,
      type,
      number,
      slug,
      folderRel,
      created,
    };
    return { ...base, brief: buildBrief(base) };
  }

  const idHit = blob.match(ID_RE);
  const type = idHit?.[1] ? normalizeType(idHit[1].split('-')[0]!) : inferSpecType(blob);
  let number: number;
  let slug: string;

  if (idHit?.[1] && idHit[2]) {
    number = Number.parseInt(idHit[2], 10);
    slug = slugifySpecGoal(blob);
    // Prefer existing folder with that id if present.
    const existing = (await readdir(featuresAbs).catch(() => [] as string[])).find((n) =>
      n.toUpperCase().startsWith(`${type}-${padSpecNumber(number)}`.toUpperCase()),
    );
    if (existing) {
      const folderRel = path.join(featuresRel, existing).replace(/\\/g, '/');
      const base = {
        id: `${type}-${padSpecNumber(number)}`,
        type,
        number,
        slug: existing.includes('-')
          ? existing.slice(existing.indexOf('-', type.length + 1) + 1)
          : slug,
        folderRel,
        created: false,
      };
      return { ...base, brief: buildBrief(base) };
    }
  } else {
    slug = slugifySpecGoal(blob);
    const existingBySlug = await findFolderForTypeAndSlug(featuresAbs, type, slug);
    if (existingBySlug) {
      const folderRel = path.join(featuresRel, existingBySlug.name).replace(/\\/g, '/');
      const base = {
        id: `${type}-${padSpecNumber(existingBySlug.number)}`,
        type,
        number: existingBySlug.number,
        slug,
        folderRel,
        created: false,
      };
      return { ...base, brief: buildBrief(base) };
    }
    number = await nextSpecNumber(featuresAbs, type);
  }

  const id = `${type}-${padSpecNumber(number)}`;
  const folderName = `${id}-${slug}`;
  const folderRel = path.join(featuresRel, folderName).replace(/\\/g, '/');
  const abs = await resolveCreatableContainedPath(root, folderRel);
  const created = await ensureDir(abs);
  const base = {
    id,
    type,
    number,
    slug,
    folderRel,
    created,
  };
  return { ...base, brief: buildBrief(base) };
}

/** Merge reserved-folder brief into optional delegate context. */
export function mergeSpecReserveContext(
  existing: string | undefined,
  reserved: ReservedSpecFolder,
): string {
  return mergeDelegateContext(existing, reserved.brief) ?? reserved.brief;
}

/** Merge an injected brief into optional delegate context (4k cap). */
export function mergeDelegateContext(
  existing: string | undefined,
  brief: string | undefined,
): string | undefined {
  const parts = [existing?.trim(), brief?.trim()].filter(
    (p): p is string => typeof p === 'string' && p.length > 0,
  );
  if (parts.length === 0) return undefined;
  return parts.join('\n\n').slice(0, 4_000);
}

const ID_GLOBAL_RE = /\b((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d{3,})\b/gi;
const RENAME_PAIR_RE =
  /\b(?:rename|renombr)\w*.*?\b((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d{3,})\b.*?\b((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d{3,})\b/i;
const FROM_TO_PAIR_RE =
  /\bfrom\s+((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d{3,})\s+to\s+((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d{3,})\b/i;

export function extractSpecIds(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(ID_GLOBAL_RE)) {
    const id = m[1]!.toUpperCase();
    if (seen.has(id)) continue;
    seen.add(id);
    found.push(id);
  }
  return found;
}

export function extractRenamePair(
  text: string,
): { fromId: string; toId: string } | undefined {
  const hit = text.match(FROM_TO_PAIR_RE) ?? text.match(RENAME_PAIR_RE);
  if (!hit?.[1] || !hit[2]) return undefined;
  const fromId = hit[1].toUpperCase();
  const toId = hit[2].toUpperCase();
  if (fromId === toId) return undefined;
  return { fromId, toId };
}

async function findFolderForId(featuresAbs: string, id: string): Promise<string | undefined> {
  const names = await readdir(featuresAbs).catch(() => [] as string[]);
  const prefix = `${id}-`.toUpperCase();
  const exact = id.toUpperCase();
  return names.find((n) => {
    const up = n.toUpperCase();
    return up === exact || up.startsWith(prefix);
  });
}

export interface ResolvedSpecPaths {
  brief: string;
  /** Project-relative folders that exist on disk. */
  folders: Array<{ id: string; folderRel: string }>;
  /** Suggested rename_path target when goal is a FEAT rename. */
  rename?: { fromRel: string; toRel: string; fromId: string; toId: string };
}

/**
 * Resolve FEAT/FIX/… ids mentioned in the goal to exact specs/features folders.
 * Injected into coding/docs/etc. so specialists do not invent truncated paths.
 */
export async function resolveSpecPathBrief(options: {
  rootPath: string;
  goal: string;
  context?: string;
}): Promise<ResolvedSpecPaths | undefined> {
  const root = await canonicalizeRoot(options.rootPath);
  const blob = `${options.goal}\n${options.context ?? ''}`;
  const ids = extractSpecIds(blob);
  if (ids.length === 0) return undefined;

  const featuresRel = 'specs/features';
  const featuresAbs = path.join(root, 'specs', 'features');
  try {
    await readdir(featuresAbs);
  } catch {
    return {
      brief: [
        'Resolved spec paths:',
        `- specs/features/ is missing — cannot resolve ${ids.join(', ')}.`,
      ].join('\n'),
      folders: [],
    };
  }

  const folders: Array<{ id: string; folderRel: string }> = [];
  const lines: string[] = [
    'Resolved spec paths (use these exact paths — do not invent or truncate slugs):',
  ];

  for (const id of ids) {
    const folderName = await findFolderForId(featuresAbs, id);
    if (folderName) {
      const folderRel = `${featuresRel}/${folderName}`;
      folders.push({ id, folderRel });
      lines.push(`- ${id} folder: ${folderRel}/`);
    } else {
      lines.push(`- ${id} folder: NOT FOUND under specs/features/`);
    }
  }

  const rename = extractRenamePair(blob);
  let renameOut: ResolvedSpecPaths['rename'];
  if (rename) {
    const fromName = await findFolderForId(featuresAbs, rename.fromId);
    if (fromName) {
      const slugMatch = fromName.match(
        /^(?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d{3,}(?:-(.*))?$/i,
      );
      const slug = slugMatch?.[1] ?? '';
      const toName = slug !== '' ? `${rename.toId}-${slug}` : rename.toId;
      const fromRel = `${featuresRel}/${fromName}`;
      const toRel = `${featuresRel}/${toName}`;
      renameOut = {
        fromRel,
        toRel,
        fromId: rename.fromId,
        toId: rename.toId,
      };
      lines.push(
        `- rename_path: from=${fromRel} to=${toRel}`,
        `- After rename_path, patch FEAT id strings inside that folder + specs/features/README.md (search_text for ${rename.fromId}).`,
      );
      const toExists = await findFolderForId(featuresAbs, rename.toId);
      if (toExists) {
        lines.push(
          `- WARNING: ${rename.toId} already has a folder (${featuresRel}/${toExists}/) — do not overwrite; stop and report.`,
        );
      }
    } else {
      lines.push(
        `- rename requested ${rename.fromId} → ${rename.toId} but ${rename.fromId} folder was not found.`,
      );
    }
  }

  lines.push('- Prefer rename_path for folder moves; never invent a shorter slug.');

  return {
    brief: lines.join('\n'),
    folders,
    ...(renameOut !== undefined ? { rename: renameOut } : {}),
  };
}
