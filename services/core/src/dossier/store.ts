import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  DossierFileSchema,
  type DossierEntryView,
  type DossierFile,
  type DossierRecord,
} from '@jarvis/contracts';
import { indexKeyForProject } from '@jarvis/brain-index';
import { dossierDir, dossierPathForProject } from './paths.js';
import { classifyFreshness } from './ttl.js';

const MAX_ENTRIES = 24;

export async function loadDossierFile(projectRoot: string): Promise<DossierFile> {
  const projectKey = indexKeyForProject(projectRoot);
  const filePath = dossierPathForProject(projectRoot);
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = DossierFileSchema.safeParse(JSON.parse(raw) as unknown);
    if (parsed.success) return parsed.data;
  } catch {
    // missing / corrupt → empty
  }
  return {
    projectKey,
    updatedAt: new Date(0).toISOString(),
    entries: [],
  };
}

export async function appendDossierEntry(
  projectRoot: string,
  entry: Omit<DossierRecord, 'id'> & { id?: string },
): Promise<DossierRecord> {
  await mkdir(dossierDir(), { recursive: true });
  const file = await loadDossierFile(projectRoot);
  const record: DossierRecord = {
    id: entry.id ?? randomUUID(),
    agentId: entry.agentId,
    ...(entry.jobId !== undefined ? { jobId: entry.jobId } : {}),
    goal: entry.goal,
    at: entry.at,
    summary: entry.summary,
    artifacts: entry.artifacts,
    sources: entry.sources,
    facts: entry.facts,
    ...(entry.data !== undefined ? { data: entry.data } : {}),
    ttlHintMs: entry.ttlHintMs,
  };
  // Newest first; keep at most one latest per agentId in the first slot group
  // by simply prepending and capping length.
  const next: DossierFile = {
    projectKey: file.projectKey,
    updatedAt: new Date().toISOString(),
    entries: [record, ...file.entries].slice(0, MAX_ENTRIES),
  };
  const filePath = dossierPathForProject(projectRoot);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return record;
}

export function toEntryViews(
  entries: DossierRecord[],
  now = new Date(),
): DossierEntryView[] {
  const nowMs = now.getTime();
  return entries.map((e) => {
    const atMs = Date.parse(e.at);
    const ageMs = Number.isFinite(atMs) ? Math.max(0, nowMs - atMs) : 0;
    return {
      ...e,
      ageMs,
      freshness: classifyFreshness(ageMs, e.ttlHintMs),
    };
  });
}

export async function listDossierEntries(
  projectRoot: string,
  options?: { agentId?: string; now?: Date },
): Promise<DossierEntryView[]> {
  const file = await loadDossierFile(projectRoot);
  let entries = file.entries;
  if (options?.agentId) {
    entries = entries.filter((e) => e.agentId === options.agentId);
  }
  return toEntryViews(entries, options?.now ?? new Date());
}
