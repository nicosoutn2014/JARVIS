import { readdir } from 'node:fs/promises';
import path from 'node:path';
import type { ResultPanel } from '@jarvis/contracts';
import { normalizeProjectRelPath } from './spec-auto-approve.js';

const PROPOSALS_ROOT = 'specs/proposals';

/** Slug for folder/file names: lowercase, hyphenated, max 48 chars. */
export function slugifyProposalName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug || 'proposal';
}

export function formatProposalDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${String(y)}-${m}-${day}`;
}

/** `specs/proposals/2026-08-07-experiences-business-unit` */
export function proposalFolderRel(date: Date, slug: string): string {
  const safe = slugifyProposalName(slug);
  return `${PROPOSALS_ROOT}/${formatProposalDate(date)}-${safe}`;
}

export function defaultProposalFileName(panel: ResultPanel): string {
  const base = slugifyProposalName(panel.title);
  switch (panel.kind) {
    case 'mockup':
    case 'wireframe':
      return `${base}.html`;
    case 'diagram':
      return `${base}.mmd`;
    case 'markdown':
      // Prefer a stable name for the main write-up when title looks like a proposal.
      if (/proposal|propuesta/i.test(panel.title)) return 'proposal.md';
      return `${base}.md`;
    case 'table':
    case 'chart':
      return `${base}.md`;
    default:
      return `${base}.md`;
  }
}

/**
 * Pick an existing `specs/proposals/*-{slug}` folder (newest by name / mtime
 * order from readdir). Returns project-relative path or undefined.
 */
export async function findExistingProposalFolder(
  projectRoot: string,
  slug: string,
): Promise<string | undefined> {
  const safe = slugifyProposalName(slug);
  const abs = path.join(projectRoot, PROPOSALS_ROOT);
  let entries: string[];
  try {
    entries = await readdir(abs);
  } catch {
    return undefined;
  }
  const suffix = `-${safe}`;
  const matches = entries
    .filter((name) => name === safe || name.endsWith(suffix))
    .filter((name) => !name.startsWith('.'))
    .sort()
    .reverse();
  const hit = matches[0];
  if (!hit) return undefined;
  return normalizeProjectRelPath(`${PROPOSALS_ROOT}/${hit}`);
}

export interface ActiveProposalBinding {
  /** Project-relative folder, e.g. specs/proposals/2026-08-07-experiences */
  folder: string;
  slug: string;
}

/**
 * Resolve which proposal folder to use for this save.
 * Reuses the session binding when the slug matches (or name is omitted).
 */
export async function resolveProposalFolder(options: {
  projectRoot: string;
  name?: string;
  active?: ActiveProposalBinding;
  now?: Date;
}): Promise<{ folder: string; slug: string; reused: boolean }> {
  const now = options.now ?? new Date();
  const namedSlug = options.name?.trim() ? slugifyProposalName(options.name) : undefined;

  if (options.active) {
    if (!namedSlug || namedSlug === options.active.slug) {
      return {
        folder: options.active.folder,
        slug: options.active.slug,
        reused: true,
      };
    }
  }

  const slug = namedSlug ?? options.active?.slug ?? 'proposal';
  const existing = await findExistingProposalFolder(options.projectRoot, slug);
  if (existing) {
    return { folder: existing, slug, reused: true };
  }

  return {
    folder: proposalFolderRel(now, slug),
    slug,
    reused: false,
  };
}

/** Ensure unique filenames within a batch (title collisions). */
export function uniquifyFileNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    if (n === 0) return name;
    const dot = name.lastIndexOf('.');
    if (dot <= 0) return `${name}-${String(n + 1)}`;
    return `${name.slice(0, dot)}-${String(n + 1)}${name.slice(dot)}`;
  });
}
