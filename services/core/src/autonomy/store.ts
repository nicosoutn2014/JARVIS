import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  AutonomyEntrySchema,
  type AutonomyEntry,
  type AutonomyEntryKind,
  type AutonomyEntryRefs,
} from '@jarvis/contracts';
import { jarvisDataDir, indexKeyForProject } from '@jarvis/brain-index';

const FileSchema = z.object({
  version: z.literal(1).default(1),
  entries: z.array(AutonomyEntrySchema).default([]),
  lastUnsolicitedBriefAt: z.string().datetime().nullable().default(null),
  lastScheduledBriefDate: z.string().nullable().default(null),
  p0EscalationsToday: z
    .object({ date: z.string(), count: z.number().int().nonnegative() })
    .nullable()
    .default(null),
});

export type AutonomyFileState = z.infer<typeof FileSchema>;

export function autonomyDir(): string {
  return path.join(jarvisDataDir(), 'autonomy');
}

export function autonomyPathForProject(projectRoot: string): string {
  return path.join(autonomyDir(), `${indexKeyForProject(projectRoot)}.json`);
}

export class AutonomyStore {
  private readonly filePath: string;
  private state: AutonomyFileState;

  private constructor(filePath: string, state: AutonomyFileState) {
    this.filePath = filePath;
    this.state = state;
  }

  static async openProject(projectRoot: string): Promise<AutonomyStore> {
    const filePath = autonomyPathForProject(projectRoot);
    await mkdir(path.dirname(filePath), { recursive: true });
    let state: AutonomyFileState = FileSchema.parse({});
    try {
      const raw = await readFile(filePath, 'utf8');
      state = FileSchema.parse(JSON.parse(raw) as unknown);
    } catch {
      await writeFile(filePath, JSON.stringify(state, null, 2), 'utf8');
    }
    return new AutonomyStore(filePath, state);
  }

  private async persist(): Promise<void> {
    await writeFile(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  listRecent(limit = 40): AutonomyEntry[] {
    return [...this.state.entries]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, limit);
  }

  listUnbriefed(): AutonomyEntry[] {
    return this.state.entries
      .filter((e) => e.briefedAt === undefined)
      .sort((a, b) => a.at.localeCompare(b.at));
  }

  async append(input: {
    kind: AutonomyEntryKind;
    summary: string;
    refs?: AutonomyEntryRefs;
    dryRun?: boolean;
  }): Promise<AutonomyEntry> {
    const entry = AutonomyEntrySchema.parse({
      id: randomUUID(),
      at: new Date().toISOString(),
      kind: input.kind,
      summary: input.summary,
      refs: input.refs ?? {},
      ...(input.dryRun !== undefined ? { dryRun: input.dryRun } : {}),
    });
    this.state.entries.push(entry);
    if (this.state.entries.length > 500) {
      this.state.entries = this.state.entries.slice(-400);
    }
    await this.persist();
    return entry;
  }

  async markBriefed(ids?: string[]): Promise<number> {
    const now = new Date().toISOString();
    const want = ids ? new Set(ids) : null;
    let n = 0;
    this.state.entries = this.state.entries.map((e) => {
      if (e.briefedAt !== undefined) return e;
      if (want && !want.has(e.id)) return e;
      n += 1;
      return { ...e, briefedAt: now };
    });
    if (n > 0) await this.persist();
    return n;
  }

  async patchEntry(
    id: string,
    update: { summary?: string; refs?: AutonomyEntryRefs },
  ): Promise<AutonomyEntry | undefined> {
    const idx = this.state.entries.findIndex((e) => e.id === id);
    if (idx < 0) return undefined;
    const cur = this.state.entries[idx]!;
    const next = AutonomyEntrySchema.parse({
      ...cur,
      ...(update.summary !== undefined ? { summary: update.summary } : {}),
      refs: { ...cur.refs, ...(update.refs ?? {}) },
    });
    this.state.entries[idx] = next;
    await this.persist();
    return next;
  }

  /** Recent Spec / Tech Lead lines for the background-job popover. */
  highlightLines(limit = 5): string[] {
    const lines: string[] = [];
    for (const e of this.listRecent(40)) {
      if (e.kind === 'spec.fix' || e.kind === 'tech_lead.decision') {
        lines.push(e.summary);
      } else if (e.kind === 'sentry.resolve.proposed' && e.refs.fixId) {
        lines.push(e.summary);
      }
      if (lines.length >= limit) break;
    }
    return lines;
  }

  get lastUnsolicitedBriefAt(): string | null {
    return this.state.lastUnsolicitedBriefAt;
  }

  async setLastUnsolicitedBriefAt(iso: string | null): Promise<void> {
    this.state.lastUnsolicitedBriefAt = iso;
    await this.persist();
  }

  get lastScheduledBriefDate(): string | null {
    return this.state.lastScheduledBriefDate;
  }

  async setLastScheduledBriefDate(ymd: string): Promise<void> {
    this.state.lastScheduledBriefDate = ymd;
    await this.persist();
  }

  p0EscalationsToday(ymd: string): number {
    if (this.state.p0EscalationsToday?.date !== ymd) return 0;
    return this.state.p0EscalationsToday.count;
  }

  async bumpP0Escalation(ymd: string): Promise<number> {
    const cur = this.state.p0EscalationsToday?.date === ymd ? this.state.p0EscalationsToday.count : 0;
    const next = cur + 1;
    this.state.p0EscalationsToday = { date: ymd, count: next };
    await this.persist();
    return next;
  }
}
