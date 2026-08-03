import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { StatsInsight, StatsMetric } from '@jarvis/contracts';
import { statsPathForProject } from './paths.js';

export interface StatsSnapshotRecord {
  id: string;
  collectedAt: string;
  ok: boolean;
  error: string | null;
  metrics: StatsMetric[];
  insights: StatsInsight[];
}

export class StatsStore {
  readonly db: DatabaseSync;
  readonly indexPath: string;

  private constructor(db: DatabaseSync, indexPath: string) {
    this.db = db;
    this.indexPath = indexPath;
  }

  static async openProject(projectRoot: string): Promise<StatsStore> {
    const indexPath = statsPathForProject(projectRoot);
    await mkdir(path.dirname(indexPath), { recursive: true });
    const db = new DatabaseSync(indexPath);
    const store = new StatsStore(db, indexPath);
    store.migrate();
    return store;
  }

  static openMemory(): StatsStore {
    const db = new DatabaseSync(':memory:');
    const store = new StatsStore(db, ':memory:');
    store.migrate();
    return store;
  }

  close(): void {
    this.db.close();
  }

  migrate(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY,
        collected_at TEXT NOT NULL,
        ok INTEGER NOT NULL,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS snapshots_collected ON snapshots(collected_at DESC);
      CREATE TABLE IF NOT EXISTS metrics (
        id TEXT PRIMARY KEY,
        snapshot_id TEXT NOT NULL,
        key TEXT NOT NULL,
        label TEXT,
        value_num REAL,
        value_json TEXT,
        unit TEXT,
        window TEXT NOT NULL,
        source TEXT NOT NULL,
        FOREIGN KEY (snapshot_id) REFERENCES snapshots(id)
      );
      CREATE INDEX IF NOT EXISTS metrics_snapshot ON metrics(snapshot_id);
      CREATE TABLE IF NOT EXISTS insights (
        id TEXT PRIMARY KEY,
        snapshot_id TEXT NOT NULL,
        key TEXT NOT NULL,
        severity TEXT NOT NULL,
        message TEXT NOT NULL,
        data_json TEXT,
        FOREIGN KEY (snapshot_id) REFERENCES snapshots(id)
      );
    `);
  }

  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO meta(key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  lastCollectedAt(): string | undefined {
    return this.getMeta('last_collected_at');
  }

  lastBriefedAt(): string | undefined {
    return this.getMeta('last_briefed_at');
  }

  markBriefed(at: string = new Date().toISOString()): void {
    this.setMeta('last_briefed_at', at);
  }

  insertSnapshot(input: {
    collectedAt?: string;
    ok: boolean;
    error?: string;
    metrics: StatsMetric[];
    insights: StatsInsight[];
  }): StatsSnapshotRecord {
    const id = randomUUID();
    const collectedAt = input.collectedAt ?? new Date().toISOString();
    this.db
      .prepare('INSERT INTO snapshots(id, collected_at, ok, error) VALUES (?, ?, ?, ?)')
      .run(id, collectedAt, input.ok ? 1 : 0, input.error ?? null);

    const insertMetric = this.db.prepare(
      `INSERT INTO metrics(id, snapshot_id, key, label, value_num, value_json, unit, window, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const m of input.metrics) {
      insertMetric.run(
        randomUUID(),
        id,
        m.key,
        m.label ?? null,
        m.valueNum ?? null,
        m.valueJson !== undefined ? JSON.stringify(m.valueJson) : null,
        m.unit ?? null,
        m.window,
        m.source,
      );
    }

    const insertInsight = this.db.prepare(
      `INSERT INTO insights(id, snapshot_id, key, severity, message, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const i of input.insights) {
      insertInsight.run(
        randomUUID(),
        id,
        i.key,
        i.severity,
        i.message,
        i.data !== undefined ? JSON.stringify(i.data) : null,
      );
    }

    this.setMeta('last_collected_at', collectedAt);
    return {
      id,
      collectedAt,
      ok: input.ok,
      error: input.error ?? null,
      metrics: input.metrics,
      insights: input.insights,
    };
  }

  latestSnapshot(): StatsSnapshotRecord | undefined {
    const row = this.db
      .prepare('SELECT id, collected_at, ok, error FROM snapshots ORDER BY collected_at DESC LIMIT 1')
      .get() as
      | { id: string; collected_at: string; ok: number; error: string | null }
      | undefined;
    if (!row) return undefined;
    return this.loadSnapshot(row.id, row.collected_at, row.ok === 1, row.error);
  }

  /**
   * Snapshot with collected_at closest to `iso` without going after it when possible;
   * otherwise the nearest overall.
   */
  snapshotNearest(iso: string): StatsSnapshotRecord | undefined {
    const targetMs = Date.parse(iso);
    if (!Number.isFinite(targetMs)) return this.latestSnapshot();

    const atOrBefore = this.db
      .prepare(
        `SELECT id, collected_at, ok, error FROM snapshots
         WHERE collected_at <= ?
         ORDER BY collected_at DESC LIMIT 1`,
      )
      .get(iso) as
      | { id: string; collected_at: string; ok: number; error: string | null }
      | undefined;
    if (atOrBefore) {
      return this.loadSnapshot(
        atOrBefore.id,
        atOrBefore.collected_at,
        atOrBefore.ok === 1,
        atOrBefore.error,
      );
    }

    const rows = this.db
      .prepare('SELECT id, collected_at, ok, error FROM snapshots')
      .all() as Array<{ id: string; collected_at: string; ok: number; error: string | null }>;
    if (rows.length === 0) return undefined;
    let best = rows[0]!;
    let bestDist = Math.abs(Date.parse(best.collected_at) - targetMs);
    for (const row of rows.slice(1)) {
      const dist = Math.abs(Date.parse(row.collected_at) - targetMs);
      if (dist < bestDist) {
        best = row;
        bestDist = dist;
      }
    }
    return this.loadSnapshot(best.id, best.collected_at, best.ok === 1, best.error);
  }

  /** Recent numeric series for a metric key (newest last, up to `limit` points). */
  seriesForKey(key: string, limit = 12): number[] {
    const rows = this.db
      .prepare(
        `SELECT m.value_num AS value_num
         FROM metrics m
         JOIN snapshots s ON s.id = m.snapshot_id
         WHERE m.key = ? AND m.value_num IS NOT NULL
         ORDER BY s.collected_at DESC
         LIMIT ?`,
      )
      .all(key, limit) as Array<{ value_num: number }>;
    return rows.map((r) => r.value_num).reverse();
  }

  /** Timed numeric series for a metric key (oldest first, up to `limit` points). */
  seriesTimedForKey(
    key: string,
    limit = 120,
  ): Array<{ at: string; value: number }> {
    const rows = this.db
      .prepare(
        `SELECT s.collected_at AS at, m.value_num AS value
         FROM metrics m
         JOIN snapshots s ON s.id = m.snapshot_id
         WHERE m.key = ? AND m.value_num IS NOT NULL
         ORDER BY s.collected_at DESC
         LIMIT ?`,
      )
      .all(key, limit) as Array<{ at: string; value: number }>;
    return rows.reverse();
  }

  private loadSnapshot(
    id: string,
    collectedAt: string,
    ok: boolean,
    error: string | null,
  ): StatsSnapshotRecord {
    const metricRows = this.db
      .prepare(
        `SELECT key, label, value_num, value_json, unit, window, source
         FROM metrics WHERE snapshot_id = ?`,
      )
      .all(id) as Array<{
      key: string;
      label: string | null;
      value_num: number | null;
      value_json: string | null;
      unit: string | null;
      window: string;
      source: string;
    }>;

    const insightRows = this.db
      .prepare(
        `SELECT key, severity, message, data_json FROM insights WHERE snapshot_id = ?`,
      )
      .all(id) as Array<{
      key: string;
      severity: string;
      message: string;
      data_json: string | null;
    }>;

    const metrics: StatsMetric[] = metricRows.map((r) => ({
      key: r.key,
      ...(r.label ? { label: r.label } : {}),
      ...(r.value_num !== null ? { valueNum: r.value_num } : {}),
      ...(r.value_json
        ? { valueJson: JSON.parse(r.value_json) as unknown }
        : {}),
      ...(r.unit ? { unit: r.unit } : {}),
      window: r.window as StatsMetric['window'],
      source: r.source,
    }));

    const insights: StatsInsight[] = insightRows.map((r) => ({
      key: r.key,
      severity: r.severity as StatsInsight['severity'],
      message: r.message,
      ...(r.data_json
        ? { data: JSON.parse(r.data_json) as Record<string, unknown> }
        : {}),
    }));

    return { id, collectedAt, ok, error, metrics, insights };
  }
}
