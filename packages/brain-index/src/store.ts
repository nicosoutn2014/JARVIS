import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BrainEdge, BrainIndexStats, BrainNode } from '@jarvis/contracts';
import { brainIndexPathFor } from './index-location.js';
import { BrainEdgeSchema, BrainIndexStatsSchema, BrainNodeSchema } from '@jarvis/contracts';

export interface StoredNoteRow {
  id: string;
  path: string;
  title: string;
  aliasesJson: string;
  tagsJson: string;
  headingsJson: string;
  mtimeMs: number;
  size: number;
  contentHash: string;
  bodyText: string;
  updatedAt: string;
  orphan: number;
}

export interface StoredEdgeRow {
  sourceId: string;
  targetId: string | null;
  targetRef: string;
  type: string;
  heading: string | null;
  weight: number;
  broken: number;
  ambiguous: number;
}

/**
 * Build an FTS5 MATCH expression from a natural-language query.
 *
 * Each word is quoted individually — which is what escapes FTS5 operators and
 * punctuation — and the words are combined with OR so a phrase like
 * "permisos y sandbox" finds the notes about either. `ORDER BY rank` (bm25) then
 * floats notes matching more of the words to the top.
 *
 * Quoting the *whole* query as one phrase, as this used to, made every
 * multi-word question return nothing: it searched for those words contiguous
 * and in that exact order, which almost never occurs in prose.
 */
export function toFtsMatch(query: string): string | undefined {
  const tokens = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return undefined;
  // Prefix-match each token so "permis" still finds "permisos".
  return tokens.map((t) => `"${t}"*`).join(' OR ');
}

/**
 * SQLite-backed brain index. Lives in Jarvis's data directory — never inside
 * the vault Markdown tree. FTS5 for full-text search; graph tables for neighbors/path.
 */
export class BrainStore {
  readonly db: DatabaseSync;
  readonly indexPath: string;

  private constructor(db: DatabaseSync, indexPath: string) {
    this.db = db;
    this.indexPath = indexPath;
  }

  /**
   * Opens the index for a project. The file lives in Jarvis's own data
   * directory, not inside the project — see index-location.ts.
   */
  static async open(projectRoot: string): Promise<BrainStore> {
    const indexPath = brainIndexPathFor(projectRoot);
    await mkdir(path.dirname(indexPath), { recursive: true });
    const db = new DatabaseSync(indexPath);
    const store = new BrainStore(db, indexPath);
    store.migrate();
    return store;
  }

  static openMemory(): BrainStore {
    const db = new DatabaseSync(':memory:');
    const store = new BrainStore(db, ':memory:');
    store.migrate();
    return store;
  }

  close(): void {
    this.db.close();
  }

  migrate(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      -- Two connections to the same file are normal here: a second core
      -- instance, or several in one test run. Without a busy timeout the
      -- loser fails outright with "database is locked" instead of waiting.
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        aliases_json TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        headings_json TEXT NOT NULL,
        mtime_ms INTEGER NOT NULL,
        size INTEGER NOT NULL,
        content_hash TEXT NOT NULL,
        body_text TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        orphan INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS edges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id TEXT NOT NULL,
        target_id TEXT,
        target_ref TEXT NOT NULL,
        type TEXT NOT NULL,
        heading TEXT,
        weight REAL NOT NULL DEFAULT 1,
        broken INTEGER NOT NULL DEFAULT 0,
        ambiguous INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS edges_source ON edges(source_id);
      CREATE INDEX IF NOT EXISTS edges_target ON edges(target_id);
      CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
        path,
        title,
        body,
        tags,
        tokenize = 'unicode61'
      );
    `);
  }

  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      { value: string } | undefined;
    return row?.value;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        'INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(key, value);
  }

  listNoteHashes(): Map<string, { contentHash: string; mtimeMs: number }> {
    const rows = this.db
      .prepare('SELECT id, content_hash AS contentHash, mtime_ms AS mtimeMs FROM notes')
      .all() as Array<{ id: string; contentHash: string; mtimeMs: number }>;
    return new Map(rows.map((r) => [r.id, { contentHash: r.contentHash, mtimeMs: r.mtimeMs }]));
  }

  deleteNotesNotIn(ids: Set<string>): void {
    const existing = this.db.prepare('SELECT id FROM notes').all() as Array<{ id: string }>;
    const del = this.db.prepare('DELETE FROM notes WHERE id = ?');
    const delFts = this.db.prepare('DELETE FROM notes_fts WHERE path = ?');
    for (const row of existing) {
      if (!ids.has(row.id)) {
        del.run(row.id);
        delFts.run(row.id);
      }
    }
  }

  upsertNote(row: StoredNoteRow): void {
    this.db
      .prepare(
        `INSERT INTO notes(
          id, path, title, aliases_json, tags_json, headings_json,
          mtime_ms, size, content_hash, body_text, updated_at, orphan
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET
          path=excluded.path,
          title=excluded.title,
          aliases_json=excluded.aliases_json,
          tags_json=excluded.tags_json,
          headings_json=excluded.headings_json,
          mtime_ms=excluded.mtime_ms,
          size=excluded.size,
          content_hash=excluded.content_hash,
          body_text=excluded.body_text,
          updated_at=excluded.updated_at,
          orphan=excluded.orphan`,
      )
      .run(
        row.id,
        row.path,
        row.title,
        row.aliasesJson,
        row.tagsJson,
        row.headingsJson,
        row.mtimeMs,
        row.size,
        row.contentHash,
        row.bodyText,
        row.updatedAt,
        row.orphan,
      );

    this.db.prepare('DELETE FROM notes_fts WHERE path = ?').run(row.id);
    const tags = JSON.parse(row.tagsJson) as string[];
    this.db
      .prepare('INSERT INTO notes_fts(path, title, body, tags) VALUES(?,?,?,?)')
      .run(row.id, row.title, row.bodyText, tags.join(' '));
  }

  replaceEdges(rows: StoredEdgeRow[]): void {
    this.db.exec('DELETE FROM edges');
    const ins = this.db.prepare(
      `INSERT INTO edges(source_id, target_id, target_ref, type, heading, weight, broken, ambiguous)
       VALUES(?,?,?,?,?,?,?,?)`,
    );
    for (const r of rows) {
      ins.run(
        r.sourceId,
        r.targetId,
        r.targetRef,
        r.type,
        r.heading,
        r.weight,
        r.broken,
        r.ambiguous,
      );
    }
  }

  setOrphans(orphanIds: Set<string>): void {
    this.db.exec('UPDATE notes SET orphan = 0');
    const upd = this.db.prepare('UPDATE notes SET orphan = 1 WHERE id = ?');
    for (const id of orphanIds) upd.run(id);
  }

  listIdentities(): Array<{ id: string; path: string; title: string; aliases: string[] }> {
    const rows = this.db
      .prepare('SELECT id, path, title, aliases_json AS aliasesJson FROM notes')
      .all() as Array<{ id: string; path: string; title: string; aliasesJson: string }>;
    return rows.map((r) => ({
      id: r.id,
      path: r.path,
      title: r.title,
      aliases: JSON.parse(r.aliasesJson) as string[],
    }));
  }

  /** Full graph snapshot for the 3D view (Prompt 6). Caps keep the payload bounded. */
  listGraph(options: { maxNodes?: number; maxEdges?: number } = {}): {
    nodes: BrainNode[];
    edges: BrainEdge[];
    truncated: boolean;
  } {
    const maxNodes = options.maxNodes ?? 2_000;
    const maxEdges = options.maxEdges ?? 8_000;
    const noteRows = this.db
      .prepare('SELECT * FROM notes ORDER BY title COLLATE NOCASE LIMIT ?')
      .all(maxNodes) as Array<Record<string, unknown>>;
    const totalNotes = (this.db.prepare('SELECT COUNT(*) AS c FROM notes').get() as { c: number })
      .c;
    const nodes = noteRows.map((r) => this.rowToNode(r));
    const idSet = new Set(nodes.map((n) => n.id));
    const edgeRows = this.db
      .prepare(
        `SELECT * FROM edges
         WHERE broken = 0 AND target_id IS NOT NULL
         ORDER BY id
         LIMIT ?`,
      )
      .all(maxEdges) as Array<Record<string, unknown>>;
    const totalEdges = (
      this.db
        .prepare('SELECT COUNT(*) AS c FROM edges WHERE broken = 0 AND target_id IS NOT NULL')
        .get() as { c: number }
    ).c;
    const edges = edgeRows
      .map((r) => this.rowToEdge(r))
      .filter((e) => e.target !== null && idSet.has(e.source) && idSet.has(e.target));
    return {
      nodes,
      edges,
      truncated: totalNotes > nodes.length || totalEdges > edgeRows.length,
    };
  }

  getNode(idOrTitleOrPath: string): BrainNode | undefined {
    const byIdOrPath = asSqliteRow(
      this.db
        .prepare('SELECT * FROM notes WHERE id = ? OR path = ?')
        .get(idOrTitleOrPath, idOrTitleOrPath),
    );
    const row =
      byIdOrPath ??
      asSqliteRow(
        this.db.prepare('SELECT * FROM notes WHERE title = ? COLLATE NOCASE').get(idOrTitleOrPath),
      );
    if (!row) return undefined;
    return this.rowToNode(row);
  }

  neighbors(nodeId: string): { outbound: BrainEdge[]; inbound: BrainEdge[] } {
    const outRows = this.db.prepare('SELECT * FROM edges WHERE source_id = ?').all(nodeId) as Array<
      Record<string, unknown>
    >;
    const inRows = this.db.prepare('SELECT * FROM edges WHERE target_id = ?').all(nodeId) as Array<
      Record<string, unknown>
    >;
    return {
      outbound: outRows.map((r) => this.rowToEdge(r)),
      inbound: inRows.map((r) => this.rowToEdge(r)),
    };
  }

  search(query: string, limit = 20): BrainNode[] {
    const match = toFtsMatch(query);
    if (match === undefined) return [];
    let rows: Array<{ path: string }>;
    try {
      rows = this.db
        .prepare(`SELECT path FROM notes_fts WHERE notes_fts MATCH ? ORDER BY rank LIMIT ?`)
        .all(match, limit) as Array<{ path: string }>;
    } catch {
      // Any residual syntax problem must not surface as a crash; an empty
      // result is the honest answer.
      return [];
    }
    const nodes: BrainNode[] = [];
    for (const r of rows) {
      const n = this.getNode(r.path);
      if (n) nodes.push(n);
    }
    return nodes;
  }

  /**
   * Unweighted BFS shortest path between two notes (via non-broken edges).
   */
  shortestPath(fromId: string, toId: string, maxDepth = 12): string[] | null {
    if (fromId === toId) return [fromId];
    const adj = new Map<string, string[]>();
    const edges = this.db
      .prepare(
        'SELECT source_id AS s, target_id AS t FROM edges WHERE broken = 0 AND target_id IS NOT NULL',
      )
      .all() as Array<{ s: string; t: string }>;
    for (const e of edges) {
      const list = adj.get(e.s) ?? [];
      list.push(e.t);
      adj.set(e.s, list);
      // treat graph as undirected for path finding in a knowledge brain
      const back = adj.get(e.t) ?? [];
      back.push(e.s);
      adj.set(e.t, back);
    }
    const prev = new Map<string, string | null>();
    const queue = [fromId];
    prev.set(fromId, null);
    let depth = 0;
    let layerSize = 1;
    while (queue.length > 0 && depth <= maxDepth) {
      const id = queue.shift()!;
      layerSize -= 1;
      for (const n of adj.get(id) ?? []) {
        if (prev.has(n)) continue;
        prev.set(n, id);
        if (n === toId) {
          const pathIds: string[] = [];
          let cur: string | null = toId;
          while (cur !== null) {
            pathIds.push(cur);
            cur = prev.get(cur) ?? null;
          }
          return pathIds.reverse();
        }
        queue.push(n);
      }
      if (layerSize === 0) {
        depth += 1;
        layerSize = queue.length;
      }
    }
    return null;
  }

  stats(brainPath: string): BrainIndexStats {
    const noteCount = (this.db.prepare('SELECT COUNT(*) AS c FROM notes').get() as { c: number }).c;
    const edgeCount = (this.db.prepare('SELECT COUNT(*) AS c FROM edges').get() as { c: number }).c;
    const brokenLinkCount = (
      this.db.prepare('SELECT COUNT(*) AS c FROM edges WHERE broken = 1').get() as { c: number }
    ).c;
    const orphanCount = (
      this.db.prepare('SELECT COUNT(*) AS c FROM notes WHERE orphan = 1').get() as { c: number }
    ).c;
    const indexedAt = this.getMeta('indexedAt') ?? new Date().toISOString();
    return BrainIndexStatsSchema.parse({
      brainPath,
      noteCount,
      edgeCount,
      brokenLinkCount,
      orphanCount,
      indexedAt,
      indexPath: this.indexPath,
    });
  }

  private rowToNode(row: Record<string, unknown>): BrainNode {
    const id = String(row['id']);
    const inbound = (
      this.db
        .prepare('SELECT COUNT(*) AS c FROM edges WHERE target_id = ? AND broken = 0')
        .get(id) as { c: number }
    ).c;
    const outbound = (
      this.db.prepare('SELECT COUNT(*) AS c FROM edges WHERE source_id = ?').get(id) as {
        c: number;
      }
    ).c;
    const orphan = Number(row['orphan']) === 1;
    return BrainNodeSchema.parse({
      id,
      path: String(row['path']),
      title: String(row['title']),
      tags: JSON.parse(String(row['tags_json'])) as string[],
      aliases: JSON.parse(String(row['aliases_json'])) as string[],
      headings: JSON.parse(String(row['headings_json'])) as string[],
      degree: inbound + outbound,
      updatedAt: String(row['updated_at']),
      status: orphan ? 'orphan' : 'normal',
    });
  }

  private rowToEdge(row: Record<string, unknown>): BrainEdge {
    const targetRaw = row['target_id'];
    const headingRaw = row['heading'];
    const target =
      targetRaw === null || targetRaw === undefined
        ? null
        : typeof targetRaw === 'string' || typeof targetRaw === 'number'
          ? String(targetRaw)
          : null;
    return BrainEdgeSchema.parse({
      source: String(row['source_id']),
      target,
      targetRef: String(row['target_ref']),
      type: row['type'],
      ...(typeof headingRaw === 'string' && headingRaw !== '' ? { heading: headingRaw } : {}),
      weight: Number(row['weight'] ?? 1),
      broken: Number(row['broken']) === 1,
      ambiguous: Number(row['ambiguous']) === 1,
    });
  }
}

function asSqliteRow(value: unknown): Record<string, unknown> | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'object') return value as Record<string, unknown>;
  return undefined;
}
