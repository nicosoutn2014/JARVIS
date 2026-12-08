import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendDossierEntry, listDossierEntries, loadDossierFile } from './store.js';
import { classifyFreshness, defaultTtlHintMs } from './ttl.js';
import { buildDossierFromJob } from './build-from-job.js';
import { formatDossierIndexForPrompt, formatDossierToolHint } from './index-text.js';

describe('dossier ttl', () => {
  it('classifies fresh / aging / stale', () => {
    const ttl = 3_600_000;
    expect(classifyFreshness(1000, ttl)).toBe('fresh');
    expect(classifyFreshness(ttl + 1, ttl)).toBe('aging');
    expect(classifyFreshness(ttl * 2 + 1, ttl)).toBe('stale');
  });

  it('defaults stats TTL to 2h', () => {
    expect(defaultTtlHintMs('stats')).toBe(2 * 3_600_000);
  });
});

describe('dossier store', () => {
  let root: string;
  const prev = process.env['JARVIS_DATA_DIR'];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'jarvis-dossier-'));
    process.env['JARVIS_DATA_DIR'] = root;
  });

  afterEach(async () => {
    if (prev === undefined) delete process.env['JARVIS_DATA_DIR'];
    else process.env['JARVIS_DATA_DIR'] = prev;
    await rm(root, { recursive: true, force: true });
  });

  it('persists entries across load and survives ordering', async () => {
    const projectRoot = join(root, 'proj');
    await appendDossierEntry(projectRoot, {
      agentId: 'stats',
      goal: 'board brief',
      at: '2026-08-01T12:00:00.000Z',
      summary: 'Twelve bookings today.',
      artifacts: [],
      sources: [],
      facts: [{ key: 'revenue.bookings.week', value: 415, label: 'Revenue week', window: 'week' }],
      ttlHintMs: defaultTtlHintMs('stats'),
    });
    await appendDossierEntry(projectRoot, {
      agentId: 'discovery',
      goal: 'auth',
      at: '2026-08-01T13:00:00.000Z',
      summary: 'JWT plus bearer.',
      artifacts: ['apps/api/auth.ts'],
      sources: [],
      facts: [{ key: 'artifact', value: 'apps/api/auth.ts' }],
      ttlHintMs: defaultTtlHintMs('discovery'),
    });

    const file = await loadDossierFile(projectRoot);
    expect(file.entries).toHaveLength(2);
    expect(file.entries[0]?.agentId).toBe('discovery');

    const statsOnly = await listDossierEntries(projectRoot, {
      agentId: 'stats',
      now: new Date('2026-08-01T12:30:00.000Z'),
    });
    expect(statsOnly).toHaveLength(1);
    expect(statsOnly[0]?.freshness).toBe('fresh');
    expect(statsOnly[0]?.facts[0]?.value).toBe(415);
  });
});

describe('buildDossierFromJob', () => {
  it('extracts stats headline facts from the snapshot view', () => {
    const entry = buildDossierFromJob({
      agentId: 'stats',
      jobId: 'job-1',
      goal: 'stats',
      summary: 'Quiet day.',
      statsView: {
        collectedAt: '2026-08-01T12:00:00.000Z',
        lastBriefedAt: null,
        ok: true,
        errors: [],
        metrics: [
          {
            key: 'revenue.bookings.week',
            valueNum: 12_000,
            window: 'week',
            source: 'mongo',
            label: 'Revenue week',
          },
          {
            key: 'bookings.created.day',
            valueNum: 0,
            window: 'day',
            source: 'mongo',
          },
        ],
        insights: [],
        cards: [],
        concepts: [
          {
            id: 'revenue',
            title: 'Revenue',
            headlineMetricKey: 'revenue.bookings.week',
            detailMetricKeys: ['revenue.bookings.week'],
            alert: false,
          },
        ],
        comparisons: [
          {
            key: 'revenue.bookings.week',
            current: 12_000,
            baseline: 10_000,
            baselineLabel: 'prior_week',
            delta: 2_000,
            deltaPct: 20,
          },
        ],
      },
    });
    expect(entry.facts.some((f) => f.key === 'revenue.bookings.week' && f.value === 12_000)).toBe(
      true,
    );
    expect(entry.data?.['collectedAt']).toBe('2026-08-01T12:00:00.000Z');
  });

  it('stores a reusable specialist payload under data.output', () => {
    const entry = buildDossierFromJob({
      agentId: 'coding',
      jobId: 'job-2',
      goal: 'run extractor',
      summary: 'Extractor returned remito 390.',
      payload: { kind: 'json', output: { proveedor: 'ACME', numero: '390' } },
    });
    expect(entry.data?.['output']).toEqual({ proveedor: 'ACME', numero: '390' });
    expect(entry.data?.['outputKind']).toBe('json');
  });
});

describe('formatDossierIndexForPrompt', () => {
  it('renders a short index with freshness', () => {
    const text = formatDossierIndexForPrompt([
      {
        id: '1',
        agentId: 'stats',
        goal: 'brief',
        at: new Date().toISOString(),
        summary: 'Twelve bookings today, up versus yesterday.',
        artifacts: [],
        sources: [],
        facts: [{ key: 'bookings.created.day', value: 12 }],
        ttlHintMs: 7_200_000,
        ageMs: 60_000,
        freshness: 'fresh',
      },
    ]);
    expect(text).toContain('[fresh] stats');
    expect(text).toContain('session_dossier');
  });

  it('flags entries that have a reusable output', () => {
    const text = formatDossierIndexForPrompt([
      {
        id: '2',
        agentId: 'coding',
        goal: 'extract',
        at: new Date().toISOString(),
        summary: 'Extractor returned remito 390.',
        artifacts: [],
        sources: [],
        facts: [],
        data: { output: { proveedor: 'ACME' }, outputKind: 'json' },
        ttlHintMs: 7 * 86_400_000,
        ageMs: 60_000,
        freshness: 'fresh',
      },
    ]);
    expect(text).toMatch(/reusable output in session_dossier/);
    expect(formatDossierToolHint([{ data: { output: { a: 1 } } } as never])).toMatch(
      /present_result/,
    );
  });
});
