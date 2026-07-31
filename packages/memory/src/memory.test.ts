import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryStore, toFtsMatch } from './store.js';
import { contentHash, projectMemoryScope } from './paths.js';

const leftovers: string[] = [];
const previous = process.env['JARVIS_DATA_DIR'];

afterEach(async () => {
  if (previous === undefined) delete process.env['JARVIS_DATA_DIR'];
  else process.env['JARVIS_DATA_DIR'] = previous;
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

async function withDataDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-mem-'));
  leftovers.push(dir);
  process.env['JARVIS_DATA_DIR'] = dir;
  return dir;
}

describe('toFtsMatch (shared)', () => {
  it('ORs quoted tokens — never one giant phrase', () => {
    expect(toFtsMatch('permisos y sandbox')).toBe('"permisos"* OR "y"* OR "sandbox"*');
  });
});

describe('MemoryStore', () => {
  it('persists project memory outside the project and survives reopen', async () => {
    await withDataDir();
    const root = '/tmp/fake-project-a';
    const store = await MemoryStore.openProject(root);
    const scope = projectMemoryScope(root);
    const saved = store.save({
      content: 'Use pnpm, never npm, in this repo.',
      kind: 'project',
      source: 'user confirmation after task',
      scope,
      confidence: 0.9,
      sensitivity: 'normal',
    });
    expect(saved.id).toBeTruthy();
    store.close();

    const again = await MemoryStore.openProject(root);
    const hits = again.search({ query: 'pnpm npm', scopes: [scope] });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.content).toContain('pnpm');
    expect(hits[0]!.source).toContain('user confirmation');
    again.close();
  });

  it('isolates projects from each other', async () => {
    await withDataDir();
    const a = await MemoryStore.openProject('/tmp/proj-a');
    const b = await MemoryStore.openProject('/tmp/proj-b');
    a.save({
      content: 'Secret convention for project A only',
      kind: 'project',
      source: 'test',
      scope: projectMemoryScope('/tmp/proj-a'),
      confidence: 1,
      sensitivity: 'normal',
    });
    const leak = b.search({
      query: 'Secret convention',
      scopes: [projectMemoryScope('/tmp/proj-b')],
    });
    expect(leak).toHaveLength(0);
    a.close();
    b.close();
  });

  it('forgets and expires memories', () => {
    const store = MemoryStore.openMemory();
    const m = store.save({
      content: 'Temporary note',
      kind: 'episodic',
      source: 'test',
      scope: 'session:x',
      confidence: 0.5,
      sensitivity: 'normal',
      expiresAt: '2000-01-01T00:00:00.000Z',
    });
    expect(store.expireDue()).toBe(1);
    expect(store.get(m.id)?.status).toBe('archived');

    const kept = store.save({
      content: 'Keep me',
      kind: 'project',
      source: 'test',
      scope: 'project:x',
      confidence: 1,
      sensitivity: 'normal',
    });
    expect(store.forget(kept.id)).toBe(true);
    expect(store.search({ query: 'Keep', scopes: ['project:x'] })).toHaveLength(0);
    store.close();
  });

  it('consolidates duplicates by content hash in the same scope', () => {
    const store = MemoryStore.openMemory();
    const first = store.save({
      content: 'Prefer Vitest',
      kind: 'project',
      source: 'first',
      scope: 'project:x',
      confidence: 0.6,
      sensitivity: 'normal',
    });
    const second = store.save({
      content: 'Prefer Vitest',
      kind: 'project',
      source: 'second confirmation',
      scope: 'project:x',
      confidence: 0.95,
      sensitivity: 'normal',
    });
    expect(second.id).toBe(first.id);
    expect(store.get(first.id)?.source).toBe('second confirmation');
    expect(contentHash('Prefer Vitest')).toBe(contentHash('prefer vitest'));
    store.close();
  });

  it('reports conflicts for the same hash', () => {
    const store = MemoryStore.openMemory();
    store.save({
      content: 'Conflict check',
      kind: 'project',
      source: 'a',
      scope: 'project:x',
      confidence: 0.5,
      sensitivity: 'normal',
    });
    expect(store.findConflicts('Conflict check', 'project:x').length).toBe(1);
    store.close();
  });
});
