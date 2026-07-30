import { cp, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { afterEach, describe, expect, it } from 'vitest';
import { openAndIndexBrain } from '../brain/runtime.js';
import { createCoreStore } from '../store.js';
import { invokeTool } from '../tools/registry.js';

const fixtureSource = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '..',
  'packages',
  'brain-index',
  'fixtures',
  'vault',
);

const leftovers: string[] = [];

afterEach(async () => {
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

/**
 * Indexing writes `{project}/.jarvis/brain-index.sqlite`, so the project root
 * must be a throwaway copy. Pointing it at the checked-in fixtures directory
 * would drop a binary index into the working tree and let a stale database from
 * a previous run change what this test observes.
 */
async function tempProjectWithVault(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-brain-'));
  leftovers.push(dir);
  await cp(fixtureSource, path.join(dir, 'vault'), { recursive: true });
  return dir;
}

describe('brain tools', () => {
  it('indexes a vault and answers brain_query / search / path', async () => {
    const root = await canonicalizeRoot(await tempProjectWithVault());
    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'fixtures',
      rootPath: root,
      selectedAt: new Date().toISOString(),
    });
    const session = SessionSchema.parse({
      id: '5a8e4b2f-0c3d-5f6a-9b7e-2d3c4b5e6f70',
      projectId: project.id,
      startedAt: new Date().toISOString(),
      status: 'active',
    });
    const store = createCoreStore();
    store.setProject(project, session);
    const runtime = await openAndIndexBrain(project, 'vault');
    store.setBrain(runtime);

    const query = await invokeTool({
      toolName: 'brain_query',
      input: { query: 'Home', includeBody: true },
      project: store.project!,
      sessionId: session.id,
      store,
    });
    expect(query.result.status).toBe('ok');
    expect((query.result.output as { found: boolean }).found).toBe(true);

    const search = await invokeTool({
      toolName: 'brain_search',
      input: { query: 'architecture' },
      project: store.project!,
      sessionId: session.id,
      store,
    });
    expect(search.result.status).toBe('ok');
    expect((search.result.output as { hits: unknown[] }).hits.length).toBeGreaterThan(0);

    const pathResult = await invokeTool({
      toolName: 'brain_path',
      input: { from: 'Home.md', to: 'Cycle B.md' },
      project: store.project!,
      sessionId: session.id,
      store,
    });
    expect(pathResult.result.status).toBe('ok');
    expect((pathResult.result.output as { found: boolean }).found).toBe(true);

    store.clearProject();
  });
});

describe('brain index passes', () => {
  // Regression: openAndIndexBrain computed updated/skipped counts and dropped
  // them, so the API could not report what a reindex actually did.
  it('reports what each index pass changed', async () => {
    const root = await canonicalizeRoot(await tempProjectWithVault());
    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'fixtures',
      rootPath: root,
      selectedAt: new Date().toISOString(),
    });

    const first = await openAndIndexBrain(project, 'vault');
    expect(first.lastPass.updatedNotes).toBeGreaterThan(0);
    expect(first.lastPass.skippedNotes).toBe(0);

    const second = await openAndIndexBrain(project, 'vault', { reuse: first.store });
    expect(second.lastPass.updatedNotes).toBe(0);
    expect(second.lastPass.skippedNotes).toBeGreaterThan(0);

    // An edited note must be picked up, not skipped by hash/mtime.
    const { writeFile } = await import('node:fs/promises');
    await writeFile(
      path.join(root, 'vault', 'Cycle A.md'),
      '# Cycle A\n\nNow [[Nowhere]].\n',
      'utf8',
    );
    const third = await openAndIndexBrain(project, 'vault', { reuse: second.store });
    expect(third.lastPass.updatedNotes).toBe(1);
    expect(third.stats.brokenLinkCount).toBeGreaterThan(first.stats.brokenLinkCount);

    third.store.close();
  });
});
