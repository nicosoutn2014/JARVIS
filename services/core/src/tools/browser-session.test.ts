import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';
import { createPermissionEngine } from '@jarvis/permissions';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { createCoreStore } from '../store.js';
import { invokeTool } from '../tools/registry.js';

const leftovers: string[] = [];

afterEach(async () => {
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('browser_session tool', () => {
  it('researches via mock, requires L3 approval, and returns closed+untrusted', async () => {
    process.env['JARVIS_BROWSER_MOCK'] = '1';
    const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-browser-proj-'));
    leftovers.push(dir);
    await writeFile(path.join(dir, 'README.md'), '# x\n', 'utf8');
    const root = await canonicalizeRoot(dir);
    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'browser-fixture',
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
    const permissions = createPermissionEngine();

    const pending = invokeTool({
      toolName: 'browser_session',
      input: { url: 'https://docs.example.com/intro', headed: false, maxPages: 2 },
      project,
      sessionId: session.id,
      store,
      permissions,
    });

    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 20));
      for (const req of permissions.pending()) {
        expect(req.level).toBe(3);
        expect(req.preview).toContain('docs.example.com');
        permissions.resolveRequest({
          requestId: req.id,
          decision: 'approve_once',
          sessionId: session.id,
        });
      }
      const raced = await Promise.race([
        pending.then((v) => ({ done: true as const, v })),
        new Promise<{ done: false }>((r) => setTimeout(() => r({ done: false }), 0)),
      ]);
      if (raced.done) {
        expect(raced.v.result.status).toBe('ok');
        const out = raced.v.result.output as {
          closed: boolean;
          pages: Array<{ untrusted: boolean; text: string }>;
          urlsVisited: string[];
        };
        expect(out.closed).toBe(true);
        expect(out.pages[0]?.untrusted).toBe(true);
        expect(out.pages[0]?.text).toContain('UNTRUSTED WEB DATA');
        expect(out.urlsVisited.length).toBeGreaterThan(0);
        expect(raced.v.events.some((e) => e.type === 'browser.closed')).toBe(true);
        return;
      }
    }
    throw new Error('browser_session did not complete');
  });
});
