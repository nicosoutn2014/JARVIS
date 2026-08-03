import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectSchema } from '@jarvis/contracts';
import { createPermissionEngine } from '@jarvis/permissions';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { createCoreStore } from '../store.js';
import { invokeTool } from './registry.js';

const leftovers: string[] = [];
const sessionId = '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f';

async function fixture(): Promise<{
  root: string;
  project: ReturnType<typeof ProjectSchema.parse>;
}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-write-'));
  leftovers.push(dir);
  await mkdir(path.join(dir, 'src'));
  await writeFile(path.join(dir, 'src', 'a.ts'), 'const x = 1;\n', 'utf8');
  const root = await canonicalizeRoot(dir);
  const project = ProjectSchema.parse({
    id: sessionId,
    displayName: 'w',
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

describe('write_patch permissions', () => {
  it('dry-run preview then apply after approve_once', async () => {
    const { root, project } = await fixture();
    const store = createCoreStore();
    const permissions = createPermissionEngine();

    const pending = invokeTool({
      toolName: 'write_patch',
      input: { path: 'src/a.ts', oldText: 'const x = 1;', newText: 'const x = 2;' },
      project,
      sessionId,
      store,
      permissions,
    });

    // Wait briefly for permission.requested
    await new Promise((r) => setTimeout(r, 50));
    const reqs = permissions.pending();
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.preview).toContain('const x = 2');

    permissions.resolveRequest({
      requestId: reqs[0]!.id,
      decision: 'approve_once',
      sessionId,
    });

    const { result } = await pending;
    expect(result.status).toBe('ok');
    const content = await readFile(path.join(root, 'src', 'a.ts'), 'utf8');
    expect(content).toContain('const x = 2');
  });

  // Regression: a symlink inside the project pointing outside made the
  // existence check fail "not found", and the write then followed the link and
  // clobbered the target outside the root before containment was re-checked.
  it('creates nested missing parents on write_patch create', async () => {
    const { root, project } = await fixture();
    const store = createCoreStore();
    const permissions = createPermissionEngine();
    const pending = invokeTool({
      toolName: 'write_patch',
      input: {
        path: 'specs/features/FEAT-108-live-clock/01-Context.md',
        create: true,
        content: '# Context\n',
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
    expect(result.status).toBe('ok');
    const written = await readFile(
      path.join(root, 'specs', 'features', 'FEAT-108-live-clock', '01-Context.md'),
      'utf8',
    );
    expect(written).toContain('# Context');
  });

  it('does not write through a symlink that points outside the project', async () => {
    const { root, project } = await fixture();
    const outside = await mkdtemp(path.join(os.tmpdir(), 'jarvis-outside-'));
    leftovers.push(outside);
    const victim = path.join(outside, 'secret.conf');
    await writeFile(victim, 'ORIGINAL', 'utf8');
    await symlink(victim, path.join(root, 'config.json'));

    const store = createCoreStore();
    const permissions = createPermissionEngine();
    const pending = invokeTool({
      toolName: 'write_patch',
      input: { path: 'config.json', create: true, content: 'OVERWRITTEN' },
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
    expect(await readFile(victim, 'utf8')).toBe('ORIGINAL');
    // A blocked escape must be auditable, not a silent error.
    expect(store.recentAudit().some((e) => e.category === 'security')).toBe(true);
  });

  it('rejects path traversal without prompting', async () => {
    const { project } = await fixture();
    const store = createCoreStore();
    const permissions = createPermissionEngine();
    const { result } = await invokeTool({
      toolName: 'write_patch',
      input: { path: '../secret', oldText: 'a', newText: 'b' },
      project,
      sessionId,
      store,
      permissions,
    });
    expect(result.status).toBe('denied');
    expect(permissions.pending()).toHaveLength(0);
  });

  it('blocks symlink escape on apply', async () => {
    const { root, project } = await fixture();
    const outside = await mkdtemp(path.join(os.tmpdir(), 'jarvis-out-'));
    leftovers.push(outside);
    await writeFile(path.join(outside, 'secret.txt'), 'secret\n', 'utf8');
    await symlink(path.join(outside, 'secret.txt'), path.join(root, 'src', 'leak.txt'));

    const store = createCoreStore();
    const permissions = createPermissionEngine();
    const pending = invokeTool({
      toolName: 'write_patch',
      input: { path: 'src/leak.txt', oldText: 'secret', newText: 'hacked' },
      project,
      sessionId,
      store,
      permissions,
    });
    await new Promise((r) => setTimeout(r, 50));
    // Preview itself should fail on escape when resolving file
    const { result } = await pending;
    expect(result.status === 'error' || result.status === 'denied').toBe(true);
  });
});

describe('run_command permissions', () => {
  it('denies sudo immediately', async () => {
    const { project } = await fixture();
    const store = createCoreStore();
    const permissions = createPermissionEngine();
    const { result } = await invokeTool({
      toolName: 'run_command',
      input: { argv: ['sudo', 'ls'] },
      project,
      sessionId,
      store,
      permissions,
    });
    expect(result.status).toBe('denied');
  });

  it('denies shell metacharacters and sh -c', async () => {
    const { project } = await fixture();
    const store = createCoreStore();
    const permissions = createPermissionEngine();
    const a = await invokeTool({
      toolName: 'run_command',
      input: { argv: ['echo', 'a;b'] },
      project,
      sessionId,
      store,
      permissions,
    });
    expect(a.result.status).toBe('denied');
    const b = await invokeTool({
      toolName: 'run_command',
      input: { argv: ['sh', '-c', 'ls'] },
      project,
      sessionId,
      store,
      permissions,
    });
    expect(b.result.status).toBe('denied');
  });

  it('runs allowlisted git status after approval', async () => {
    const { root, project } = await fixture();
    // init git so status works
    const { spawnSync } = await import('node:child_process');
    spawnSync('git', ['init'], { cwd: root });

    const store = createCoreStore();
    const permissions = createPermissionEngine();
    const pending = invokeTool({
      toolName: 'run_command',
      input: { argv: ['git', 'status', '--short'] },
      project,
      sessionId,
      store,
      permissions,
    });
    await new Promise((r) => setTimeout(r, 50));
    const reqs = permissions.pending();
    expect(reqs.length).toBe(1);
    permissions.resolveRequest({
      requestId: reqs[0]!.id,
      decision: 'approve_once',
      sessionId,
    });
    const { result } = await pending;
    expect(result.status).toBe('ok');
  });

  // Regression: the approval preview used to show only "$ node x.js", giving
  // the user no way to see what the script actually does.
  it('shows the script body when previewing an interpreter run', async () => {
    const { root, project } = await fixture();
    await writeFile(path.join(root, 'x.js'), 'console.log("side effects here");\n', 'utf8');

    const store = createCoreStore();
    const permissions = createPermissionEngine();
    const pending = invokeTool({
      toolName: 'run_command',
      input: { argv: ['node', 'x.js'] },
      project,
      sessionId,
      store,
      permissions,
    });
    await new Promise((r) => setTimeout(r, 50));
    const reqs = permissions.pending();
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.level).toBe(2);
    expect(reqs[0]!.preview).toContain('side effects here');

    permissions.resolveRequest({ requestId: reqs[0]!.id, decision: 'reject', sessionId });
    const { result } = await pending;
    expect(result.status).toBe('denied');
  });

  it('shows the package.json line when previewing a script run', async () => {
    const { root, project } = await fixture();
    await writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({ scripts: { build: 'tsc -p . && echo done' } }),
      'utf8',
    );

    const store = createCoreStore();
    const permissions = createPermissionEngine();
    const pending = invokeTool({
      toolName: 'run_command',
      input: { argv: ['pnpm', 'run', 'build'] },
      project,
      sessionId,
      store,
      permissions,
    });
    await new Promise((r) => setTimeout(r, 50));
    const reqs = permissions.pending();
    expect(reqs[0]!.preview).toContain('tsc -p . && echo done');
    permissions.resolveRequest({ requestId: reqs[0]!.id, decision: 'reject', sessionId });
    await pending;
  });
});
