import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';
import { createPermissionEngine } from '@jarvis/permissions';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { createCoreStore } from '../store.js';
import { invokeTool } from '../tools/registry.js';
import { redactLogs } from '../dev/redact-logs.js';
import { detectTestCommand } from '../dev/detect-package.js';
import { ServiceManager } from '../dev/services.js';
import { previewStageFiles } from '../tools/git-write.js';

const leftovers: string[] = [];

afterEach(async () => {
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

async function gitRepo(): Promise<{
  root: string;
  store: ReturnType<typeof createCoreStore>;
  project: ReturnType<typeof ProjectSchema.parse>;
  sessionId: string;
}> {
  const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-git-'));
  leftovers.push(dir);
  spawnSync('git', ['init'], { cwd: dir, encoding: 'utf8' });
  spawnSync('git', ['config', 'user.email', 'jarvis@test'], { cwd: dir });
  spawnSync('git', ['config', 'user.name', 'Jarvis Test'], { cwd: dir });
  await writeFile(path.join(dir, 'README.md'), '# fixture\n', 'utf8');
  spawnSync('git', ['add', 'README.md'], { cwd: dir });
  spawnSync('git', ['commit', '-m', 'init'], { cwd: dir });
  const root = await canonicalizeRoot(dir);
  const project = ProjectSchema.parse({
    id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
    displayName: 'git-fixture',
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
  return { root, store, project, sessionId: session.id };
}

describe('redactLogs', () => {
  it('redacts API keys and assignments from logs', () => {
    const r = redactLogs('API_KEY=sk-abcdefghijklmnopqrstuvwxyz012345 password=hunter2');
    expect(r.text).toContain('[redacted]');
    expect(r.text).not.toContain('sk-abcd');
    expect(r.count).toBeGreaterThan(0);
  });
});

describe('detectTestCommand', () => {
  it('detects pnpm test from package.json', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-pkg-'));
    leftovers.push(dir);
    await writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({ scripts: { test: 'vitest run' } }),
      'utf8',
    );
    await writeFile(path.join(dir, 'pnpm-lock.yaml'), '', 'utf8');
    const det = await detectTestCommand(dir);
    expect(det.known).toBe(true);
    expect(det.argv).toEqual(['pnpm', 'test']);
  });

  it('marks unknown scripts as not known', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-pkg2-'));
    leftovers.push(dir);
    await writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({ scripts: { dance: 'echo hi' } }),
      'utf8',
    );
    const det = await detectTestCommand(dir, 'dance');
    expect(det.known).toBe(false);
    expect(det.argv).toEqual(['pnpm', 'run', 'dance']);
  });
});

describe('git workflow tools', () => {
  it('status, branch, stage, commit without push', async () => {
    const { store, project, sessionId, root } = await gitRepo();
    const permissions = createPermissionEngine();

    async function withApproval<T>(run: () => Promise<T>): Promise<T> {
      const pending = run();
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 25));
        for (const req of permissions.pending()) {
          permissions.resolveRequest({
            requestId: req.id,
            decision: 'approve_once',
            sessionId,
          });
        }
        // Prefer Promise.race so we don't spin forever if already settled.
        const settled = await Promise.race([
          pending.then((v) => ({ done: true as const, v })),
          new Promise<{ done: false }>((r) => setTimeout(() => r({ done: false }), 0)),
        ]);
        if (settled.done) return settled.v;
      }
      return pending;
    }

    const status = await invokeTool({
      toolName: 'git_status',
      input: {},
      project,
      sessionId,
      store,
    });
    expect(status.result.status).toBe('ok');

    const branch = await withApproval(() =>
      invokeTool({
        toolName: 'create_branch',
        input: { name: 'feat/prompt-10', checkout: true },
        project,
        sessionId,
        store,
        permissions,
      }),
    );
    expect(branch.result.status).toBe('ok');

    await writeFile(path.join(root, 'note.txt'), 'hello\n', 'utf8');
    const stage = await withApproval(() =>
      invokeTool({
        toolName: 'stage_files',
        input: { paths: ['note.txt'] },
        project,
        sessionId,
        store,
        permissions,
      }),
    );
    expect(stage.result.status).toBe('ok');

    const diff = await invokeTool({
      toolName: 'git_diff',
      input: { staged: true },
      project,
      sessionId,
      store,
    });
    expect(diff.result.status).toBe('ok');
    const diffOut = diff.result.output as { hasChanges: boolean };
    expect(diffOut.hasChanges).toBe(true);

    const commit = await withApproval(() =>
      invokeTool({
        toolName: 'create_commit',
        input: { message: 'Add note for prompt 10' },
        project,
        sessionId,
        store,
        permissions,
      }),
    );
    expect(commit.result.status).toBe('ok');

    // Push must remain unavailable via run_command.
    const push = await invokeTool({
      toolName: 'run_command',
      input: { argv: ['git', 'push'] },
      project,
      sessionId,
      store,
      permissions,
    });
    expect(push.result.status).toBe('denied');
  });
});

describe('stage_files preview', () => {
  // Regression: the preview showed only "$ git add -- ." so a user approving a
  // directory or glob could not see it sweeping in untracked files, which a
  // level-2 create_commit would then commit.
  it('lists the files a directory path would actually stage', async () => {
    const { root } = await gitRepo();
    await writeFile(path.join(root, 'never-approved.txt'), 'secret\n', 'utf8');
    await writeFile(path.join(root, 'also-new.txt'), 'x\n', 'utf8');

    const preview = await previewStageFiles({ paths: ['.'] }, root);
    expect(preview).toBeTruthy();
    expect(preview).toContain('never-approved.txt');
    expect(preview).toContain('also-new.txt');
    expect(preview).toContain('Will stage');
  });

  it('says so plainly when there is nothing to stage', async () => {
    const { root } = await gitRepo();
    const preview = await previewStageFiles({ paths: ['.'] }, root);
    expect(preview).toContain('Nothing to stage');
  });
});

describe('ServiceManager', () => {
  it('starts, logs, and stops a mock process', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-svc-'));
    leftovers.push(dir);
    await mkdir(dir, { recursive: true });
    const script = path.join(dir, 'loop.mjs');
    await writeFile(
      script,
      'setInterval(() => console.log("API_KEY=sk-abcdefghijklmnopqrstuvwxyz012345"), 20);\n',
      'utf8',
    );
    const mgr = new ServiceManager();
    const started = mgr.start({
      argv: ['node', 'loop.mjs'],
      cwd: dir,
    });
    expect(started.pid).toBeGreaterThan(0);

    // Poll rather than sleep a fixed 100ms: spawning node and getting its first
    // line past the 20ms interval takes longer than that whenever the machine is
    // busy, which made this fail under the full suite while passing alone.
    const deadline = Date.now() + 10_000;
    let logs = mgr.readLogs(started.id);
    while ((logs?.logs ?? '') === '' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
      logs = mgr.readLogs(started.id);
    }
    expect(logs?.logs).toBeTruthy();
    expect(logs?.logs).toContain('[redacted]');
    expect(logs?.logs).not.toContain('sk-abcd');

    const stopped = mgr.stop(started.id);
    expect(stopped?.status).toBe('killed');
    mgr.shutdownAll();
  });
});
