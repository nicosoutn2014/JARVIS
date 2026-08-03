import { cp, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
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
const previousDataDir = process.env['JARVIS_DATA_DIR'];
let dataDir: string;

// The index now lives in Jarvis's own data directory, so tests must redirect it
// or they would write into the developer's real Application Support folder.
beforeAll(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-data-'));
  process.env['JARVIS_DATA_DIR'] = dataDir;
});

afterAll(async () => {
  if (previousDataDir === undefined) delete process.env['JARVIS_DATA_DIR'];
  else process.env['JARVIS_DATA_DIR'] = previousDataDir;
  await rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
});

afterEach(async () => {
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

/**
 * Indexing writes under Jarvis's data directory (`brainIndexPathFor`), so the
 * project root stays free of derived SQLite files. Tests redirect via
 * `JARVIS_DATA_DIR`.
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

describe('brain auto-mount', () => {
  // The product behaviour the plan now states: opening a project with a brain
  // mounts it without a second question.
  it('mounts a recognizable brain when the project is selected', async () => {
    const root = await canonicalizeRoot(await tempProjectWithVault());
    const { startCoreServer } = await import('../server.js');
    const core = await startCoreServer({ port: 0 });
    try {
      const base = `http://127.0.0.1:${core.port}`;
      const res = await fetch(`${base}/v1/project`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: root }),
      });
      const body = (await res.json()) as { brain?: { status: string; brainPath?: string } };
      expect(body.brain?.status).toBe('indexing');
      expect(body.brain?.brainPath).toBe('vault');

      // Indexing is detached, so wait for it to settle.
      let status = 'none';
      for (let i = 0; i < 60 && status !== 'ready'; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const got = (await (await fetch(`${base}/v1/brain`)).json()) as { status: string };
        status = got.status;
      }
      expect(status).toBe('ready');
    } finally {
      await core.shutdown();
    }
  });

  // Absence of a brain is normal and must be silent.
  it('proceeds silently for a project with no brain', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-nobrain-'));
    leftovers.push(dir);
    const { startCoreServer } = await import('../server.js');
    const core = await startCoreServer({ port: 0 });
    try {
      const base = `http://127.0.0.1:${core.port}`;
      const res = await fetch(`${base}/v1/project`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: dir }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { brain?: { status: string } };
      expect(body.brain?.status).toBe('none');
      const brain = (await (await fetch(`${base}/v1/brain`)).json()) as { status: string };
      expect(brain.status).toBe('none');
    } finally {
      await core.shutdown();
    }
  });
});

describe('retrieval events reach the client', () => {
  // Regression: brain.node.read was emitted by the tools but filtered out of
  // the chat stream, so the 3D view had no data to highlight with.
  it('streams brain.node.read over /v1/chat', async () => {
    const root = await canonicalizeRoot(await tempProjectWithVault());
    const { startCoreServer } = await import('../server.js');
    const { MockProvider, getProfile } = await import('@jarvis/model-gateway');

    const provider = new MockProvider();
    // Jarvis delegates to discovery; discovery runs brain_search (jarvis no longer
    // has brain tools on the happy path).
    provider.enqueue({
      events: [
        {
          type: 'tool_call',
          call: {
            id: 'c1',
            name: 'delegate',
            arguments: {
              agentId: 'discovery',
              goal: 'Qué dice el brain sobre arquitectura',
            },
          },
        },
      ],
    });
    provider.enqueue({
      events: [
        {
          type: 'tool_call',
          call: { id: 'c2', name: 'brain_search', arguments: { query: 'architecture' } },
        },
      ],
    });
    provider.enqueue({
      events: [
        { type: 'text.delta', text: 'Hay notas de arquitectura en el brain.' },
        { type: 'done', finishReason: 'stop' },
      ],
    });
    provider.enqueue({
      events: [
        { type: 'text.delta', text: 'El brain describe la arquitectura del proyecto.' },
        { type: 'done', finishReason: 'stop' },
      ],
    });
    const profile = getProfile('mock');
    const core = await startCoreServer({
      port: 0,
      model: {
        provider,
        profile,
        profiles: [profile],
        openCodeAvailable: false,
        resolveProfile: () => profile,
      },
    });
    try {
      const base = `http://127.0.0.1:${core.port}`;
      await fetch(`${base}/v1/project`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: root }),
      });
      for (let i = 0; i < 60; i++) {
        const got = (await (await fetch(`${base}/v1/brain`)).json()) as { status: string };
        if (got.status === 'ready') break;
        await new Promise((r) => setTimeout(r, 100));
      }

      const chat = await fetch(`${base}/v1/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: '¿Qué dice el brain sobre arquitectura?' }),
      });
      const ndjson = await chat.text();
      const types = ndjson
        .trim()
        .split('\n')
        .map((l) => (JSON.parse(l) as { type: string }).type);
      expect(types).toContain('brain.node.read');
    } finally {
      await core.shutdown();
    }
  });
});
