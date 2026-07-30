import type { BrainIndexStats } from '@jarvis/contracts';
import { canonicalizeRoot, resolveContainedDirectory } from '@jarvis/project-sandbox';
import { parseMarkdownNote } from './parse.js';
import { resolveLinkTarget } from './resolve.js';
import { BrainStore, type StoredEdgeRow, type StoredNoteRow } from './store.js';
import { walkVaultMarkdown } from './walk.js';
import { toPosix } from './paths.js';
import { brainIndexPathFor } from './index-location.js';

export interface IndexBrainOptions {
  projectRoot: string;
  /** Project-relative brain directory. */
  brainPath: string;
  store?: BrainStore;
  signal?: AbortSignal;
  /** Force re-parse even when content hash matches. */
  force?: boolean;
}

export interface IndexBrainResult {
  store: BrainStore;
  stats: BrainIndexStats;
  updatedNotes: number;
  skippedNotes: number;
}

/**
 * Incrementally index a vault into SQLite under Jarvis's data directory
 * (`brainIndexPathFor`). Never modifies Markdown files.
 */
export async function indexBrain(options: IndexBrainOptions): Promise<IndexBrainResult> {
  const projectRoot = await canonicalizeRoot(options.projectRoot);
  const brainAbs = await resolveContainedDirectory(projectRoot, options.brainPath);
  const store = options.store ?? (await BrainStore.open(projectRoot));
  const files = await walkVaultMarkdown(brainAbs, {
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  });
  const existing = store.listNoteHashes();
  const seen = new Set<string>();
  let updatedNotes = 0;
  let skippedNotes = 0;

  // Phase 1: upsert note metadata / FTS for changed files
  for (const file of files) {
    if (options.signal?.aborted) throw new Error('cancelled');
    const id = file.relativePath;
    seen.add(id);
    const prev = existing.get(id);
    if (
      !options.force &&
      prev &&
      prev.contentHash === file.contentHash &&
      prev.mtimeMs === file.mtimeMs
    ) {
      skippedNotes += 1;
      continue;
    }
    const parsed = parseMarkdownNote(file.relativePath, file.content);
    const row: StoredNoteRow = {
      id,
      path: parsed.path,
      title: parsed.title,
      aliasesJson: JSON.stringify(parsed.aliases),
      tagsJson: JSON.stringify(parsed.tags),
      headingsJson: JSON.stringify(parsed.headings),
      mtimeMs: file.mtimeMs,
      size: file.size,
      contentHash: file.contentHash,
      bodyText: parsed.bodyText,
      updatedAt: new Date(file.mtimeMs).toISOString(),
      orphan: 0,
    };
    store.upsertNote(row);
    // Stash links in a side channel via meta would be heavy; re-parse for edges below.
    updatedNotes += 1;
  }

  store.deleteNotesNotIn(seen);

  // Phase 2: rebuild edges from current file contents (cheap for typical vaults)
  const identities = store.listIdentities();
  const edges: StoredEdgeRow[] = [];
  const inbound = new Map<string, number>();

  for (const file of files) {
    if (options.signal?.aborted) throw new Error('cancelled');
    const parsed = parseMarkdownNote(file.relativePath, file.content);
    for (const link of parsed.links) {
      const resolved = resolveLinkTarget(link.target, parsed.path, identities);
      edges.push({
        sourceId: parsed.path,
        targetId: resolved.targetId,
        targetRef: link.target,
        type: link.type,
        heading: link.heading ?? null,
        weight: 1,
        broken: resolved.broken ? 1 : 0,
        ambiguous: resolved.ambiguous ? 1 : 0,
      });
      if (resolved.targetId) {
        inbound.set(resolved.targetId, (inbound.get(resolved.targetId) ?? 0) + 1);
      }
    }
  }
  store.replaceEdges(edges);

  // Orphans: notes with no inbound non-broken edges (and more than one note in vault)
  const orphans = new Set<string>();
  if (identities.length > 1) {
    for (const n of identities) {
      if ((inbound.get(n.id) ?? 0) === 0) orphans.add(n.id);
    }
  }
  store.setOrphans(orphans);

  const indexedAt = new Date().toISOString();
  store.setMeta('indexedAt', indexedAt);
  store.setMeta('brainPath', toPosix(options.brainPath));
  store.setMeta('brainAbs', brainAbs);

  const stats = store.stats(toPosix(options.brainPath));
  return { store, stats, updatedNotes, skippedNotes };
}

export function defaultIndexPath(projectRoot: string): string {
  return brainIndexPathFor(projectRoot);
}
