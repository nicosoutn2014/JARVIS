import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { MemoryRecordSchema, type MemoryRecord, type MemorySensitivity } from '@jarvis/contracts';
import { toFtsMatch } from '@jarvis/brain-index';
import { contentHash, globalMemoryPath, memoryPathForProject } from './paths.js';

export interface SaveMemoryInput {
  content: string;
  kind: 'episodic' | 'project' | 'global';
  source: string;
  scope: string;
  confidence: number;
  sensitivity: MemorySensitivity;
  status?: MemoryRecord['status'];
  expiresAt?: string;
  sessionId?: string;
  projectId?: string;
}

export interface SearchMemoryOptions {
  query: string;
  limit?: number;
  scopes?: readonly string[];
  includeGlobal?: boolean;
  kinds?: readonly SaveMemoryInput['kind'][];
}

/**
 * SQLite + FTS5 memory store. Uses `toFtsMatch` from brain-index so multi-word
 * queries never become a single quoted phrase (HANDOFF Prompt 9).
 */
export class MemoryStore {
  readonly db: DatabaseSync;
  readonly indexPath: string;

  private constructor(db: DatabaseSync, indexPath: string) {
    this.db = db;
    this.indexPath = indexPath;
  }

  static async openProject(projectRoot: string): Promise<MemoryStore> {
    const indexPath = memoryPathForProject(projectRoot);
    await mkdir(path.dirname(indexPath), { recursive: true });
    const db = new DatabaseSync(indexPath);
    const store = new MemoryStore(db, indexPath);
    store.migrate();
    return store;
  }

  static async openGlobal(): Promise<MemoryStore> {
    const indexPath = globalMemoryPath();
    await mkdir(path.dirname(indexPath), { recursive: true });
    const db = new DatabaseSync(indexPath);
    const store = new MemoryStore(db, indexPath);
    store.migrate();
    return store;
  }

  static openMemory(): MemoryStore {
    const db = new DatabaseSync(':memory:');
    const store = new MemoryStore(db, ':memory:');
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
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        source TEXT NOT NULL,
        scope TEXT NOT NULL,
        confidence REAL NOT NULL,
        sensitivity TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        expires_at TEXT,
        session_id TEXT,
        project_id TEXT,
        content_hash TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS memories_scope_status ON memories(scope, status);
      CREATE INDEX IF NOT EXISTS memories_kind ON memories(kind);
      CREATE INDEX IF NOT EXISTS memories_hash ON memories(content_hash);
      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        id UNINDEXED,
        content,
        source
      );
    `);
  }

  save(input: SaveMemoryInput): MemoryRecord {
    const now = new Date().toISOString();
    const hash = contentHash(input.content);
    const existing = asRow(
      this.db
        .prepare(
          `SELECT * FROM memories
           WHERE scope = ? AND content_hash = ? AND status != 'forgotten'
           ORDER BY updated_at DESC LIMIT 1`,
        )
        .get(input.scope, hash),
    );
    if (existing) {
      const id = String(existing['id']);
      return (
        this.update(id, {
          content: input.content,
          source: input.source,
          status: input.status ?? 'active',
          confidence: input.confidence,
          ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
        }) ?? this.get(id)!
      );
    }

    const id = randomUUID();
    const status = input.status ?? 'active';
    this.db
      .prepare(
        `INSERT INTO memories (
          id, kind, content, source, scope, confidence, sensitivity, status,
          created_at, updated_at, expires_at, session_id, project_id, content_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.kind,
        input.content,
        input.source,
        input.scope,
        input.confidence,
        input.sensitivity,
        status,
        now,
        now,
        input.expiresAt ?? null,
        input.sessionId ?? null,
        input.projectId ?? null,
        hash,
      );
    this.db
      .prepare('INSERT INTO memories_fts(id, content, source) VALUES(?,?,?)')
      .run(id, input.content, input.source);
    return this.get(id)!;
  }

  get(id: string): MemoryRecord | undefined {
    const row = asRow(this.db.prepare('SELECT * FROM memories WHERE id = ?').get(id));
    if (!row) return undefined;
    return rowToRecord(row);
  }

  list(
    options: {
      scopes?: readonly string[];
      status?: readonly MemoryRecord['status'][];
      limit?: number;
    } = {},
  ): MemoryRecord[] {
    this.expireDue();
    const limit = options.limit ?? 100;
    const statuses = options.status ?? ['active', 'pinned'];
    const statusPlaceholders = statuses.map(() => '?').join(',');
    let sql = `SELECT * FROM memories WHERE status IN (${statusPlaceholders})`;
    const params: Array<string | number> = [...statuses];
    if (options.scopes && options.scopes.length > 0) {
      sql += ` AND scope IN (${options.scopes.map(() => '?').join(',')})`;
      params.push(...options.scopes);
    }
    sql += " ORDER BY CASE status WHEN 'pinned' THEN 0 ELSE 1 END, updated_at DESC LIMIT ?";
    params.push(limit);
    const rows = this.db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    return rows.map(rowToRecord);
  }

  search(options: SearchMemoryOptions): MemoryRecord[] {
    this.expireDue();
    const match = toFtsMatch(options.query);
    if (match === undefined) return [];
    const limit = options.limit ?? 20;
    let sql = `
      SELECT m.* FROM memories_fts f
      JOIN memories m ON m.id = f.id
      WHERE memories_fts MATCH ?
        AND m.status IN ('active', 'pinned')
    `;
    const params: Array<string | number> = [match];
    if (options.kinds && options.kinds.length > 0) {
      sql += ` AND m.kind IN (${options.kinds.map(() => '?').join(',')})`;
      params.push(...options.kinds);
    }
    if (options.scopes && options.scopes.length > 0) {
      const scopes = [...options.scopes];
      if (options.includeGlobal) scopes.push('global');
      sql += ` AND m.scope IN (${scopes.map(() => '?').join(',')})`;
      params.push(...scopes);
    } else if (options.includeGlobal === false) {
      sql += ` AND m.scope != 'global'`;
    }
    sql += ` ORDER BY
      CASE m.status WHEN 'pinned' THEN 0 ELSE 1 END,
      rank,
      m.updated_at DESC
      LIMIT ?`;
    params.push(limit);
    try {
      const rows = this.db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
      return rows.map(rowToRecord);
    } catch {
      return [];
    }
  }

  update(
    id: string,
    patch: Partial<
      Pick<MemoryRecord, 'content' | 'source' | 'status' | 'confidence' | 'expiresAt'>
    >,
  ): MemoryRecord | undefined {
    const current = this.get(id);
    if (!current || current.status === 'forgotten') return undefined;
    const now = new Date().toISOString();
    const content = patch.content ?? current.content;
    const source = patch.source ?? current.source;
    const hash = contentHash(content);
    const expiresAt = patch.expiresAt === undefined ? (current.expiresAt ?? null) : patch.expiresAt;
    this.db
      .prepare(
        `UPDATE memories SET
          content = ?, source = ?, status = ?, confidence = ?,
          expires_at = ?, content_hash = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        content,
        source,
        patch.status ?? current.status,
        patch.confidence ?? current.confidence,
        expiresAt,
        hash,
        now,
        id,
      );
    this.db.prepare('DELETE FROM memories_fts WHERE id = ?').run(id);
    this.db
      .prepare('INSERT INTO memories_fts(id, content, source) VALUES(?,?,?)')
      .run(id, content, source);
    return this.get(id);
  }

  forget(id: string): boolean {
    const current = this.get(id);
    if (!current) return false;
    this.db
      .prepare(`UPDATE memories SET status = 'forgotten', updated_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), id);
    this.db.prepare('DELETE FROM memories_fts WHERE id = ?').run(id);
    return true;
  }

  expireDue(): number {
    const now = new Date().toISOString();
    const due = this.db
      .prepare(
        `SELECT id FROM memories
         WHERE expires_at IS NOT NULL AND expires_at <= ?
           AND status IN ('active', 'pending')`,
      )
      .all(now) as Array<{ id: string }>;
    for (const row of due) {
      this.db
        .prepare(`UPDATE memories SET status = 'archived', updated_at = ? WHERE id = ?`)
        .run(now, row.id);
      this.db.prepare('DELETE FROM memories_fts WHERE id = ?').run(row.id);
    }
    return due.length;
  }

  findConflicts(content: string, scope: string): MemoryRecord[] {
    const hash = contentHash(content);
    const rows = this.db
      .prepare(
        `SELECT * FROM memories
         WHERE scope = ? AND content_hash = ? AND status IN ('active', 'pinned', 'pending')`,
      )
      .all(scope, hash) as Array<Record<string, unknown>>;
    return rows.map(rowToRecord);
  }
}

function asRow(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object') return undefined;
  return value as Record<string, unknown>;
}

function rowToRecord(row: Record<string, unknown>): MemoryRecord {
  return MemoryRecordSchema.parse({
    id: row['id'],
    kind: row['kind'],
    content: row['content'],
    source: row['source'],
    scope: row['scope'],
    confidence: row['confidence'],
    sensitivity: row['sensitivity'],
    status: row['status'],
    createdAt: row['created_at'],
    updatedAt: row['updated_at'],
    ...(row['expires_at'] ? { expiresAt: row['expires_at'] } : {}),
    ...(row['session_id'] ? { sessionId: row['session_id'] } : {}),
    ...(row['project_id'] ? { projectId: row['project_id'] } : {}),
  });
}

export { toFtsMatch };
