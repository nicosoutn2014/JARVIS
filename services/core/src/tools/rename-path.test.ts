import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectSchema } from '@jarvis/contracts';
import { createPermissionEngine, evaluateTool } from '@jarvis/permissions';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { createCoreStore } from '../store.js';
import { invokeTool } from './registry.js';
import { renamePathDeclaration } from './rename-path.js';

const leftovers: string[] = [];
const sessionId = '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f';

async function fixture(): Promise<{
  root: string;
  project: ReturnType<typeof ProjectSchema.parse>;
}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-rename-'));
  leftovers.push(dir);
  await mkdir(path.join(dir, 'specs', 'features', 'FEAT-115-old'), { recursive: true });
  await writeFile(
    path.join(dir, 'specs', 'features', 'FEAT-115-old', '01-Context.md'),
    '# FEAT-115\n',
    'utf8',
  );
  const root = await canonicalizeRoot(dir);
  const project = ProjectSchema.parse({
    id: sessionId,
    displayName: 'r',
    rootPath: root,
    selectedAt: new Date().toISOString(),
  });
  return { root, project };
}

afterEach(async () => {
  const { rm } = await import('node:fs/promises');
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('rename_path', () => {
  it('renames a FEAT folder after approval', async () => {
    const { root, project } = await fixture();
    const store = createCoreStore();
    const permissions = createPermissionEngine();
    const pending = invokeTool({
      toolName: 'rename_path',
      input: {
        from: 'specs/features/FEAT-115-old',
        to: 'specs/features/FEAT-109-old',
      },
      project,
      sessionId,
      store,
      permissions,
    });
    await new Promise((r) => setTimeout(r, 50));
    const reqs = permissions.pending();
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.preview).toContain('FEAT-109-old');
    permissions.resolveRequest({
      requestId: reqs[0]!.id,
      decision: 'approve_once',
      sessionId,
    });
    const { result } = await pending;
    expect(result.status).toBe('ok');
    const body = await readFile(
      path.join(root, 'specs', 'features', 'FEAT-109-old', '01-Context.md'),
      'utf8',
    );
    expect(body).toContain('FEAT-115');
    await expect(
      readFile(path.join(root, 'specs', 'features', 'FEAT-115-old', '01-Context.md'), 'utf8'),
    ).rejects.toThrow();
  });

  it('denies path escape', () => {
    const r = evaluateTool(renamePathDeclaration, {
      from: '../outside',
      to: 'specs/features/x',
    });
    expect(r.denied).toMatch(/project-relative/);
    expect(r.level).toBe(4);
  });

  it('refuses overwrite when destination exists', async () => {
    const { root, project } = await fixture();
    await mkdir(path.join(root, 'specs', 'features', 'FEAT-109-old'), { recursive: true });
    const store = createCoreStore();
    const permissions = createPermissionEngine();
    const pending = invokeTool({
      toolName: 'rename_path',
      input: {
        from: 'specs/features/FEAT-115-old',
        to: 'specs/features/FEAT-109-old',
      },
      project,
      sessionId,
      store,
      permissions,
    });
    await new Promise((r) => setTimeout(r, 50));
    for (const r of permissions.pending()) {
      permissions.resolveRequest({ requestId: r.id, decision: 'approve_once', sessionId });
    }
    const { result } = await pending;
    expect(result.status).not.toBe('ok');
    expect(result.error).toMatch(/already exists/i);
  });
});
