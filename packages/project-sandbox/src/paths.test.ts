import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  canonicalizeRoot,
  isContained,
  resolveContainedFile,
  resolveContainedPath,
  resolveCreatableContainedPath,
  shouldIgnoreDir,
  toProjectRelative,
} from './index.js';
import { SandboxError } from './errors.js';

const leftovers: string[] = [];

async function makeFixture(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-sandbox-'));
  leftovers.push(dir);
  await mkdir(path.join(dir, 'src'));
  await writeFile(path.join(dir, 'src', 'hello.txt'), 'hello\n', 'utf8');
  await mkdir(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
  await writeFile(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'export {}', 'utf8');
  return dir;
}

afterEach(async () => {
  // Best-effort cleanup; tests must not depend on leftover state.
  const { rm } = await import('node:fs/promises');
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('shouldIgnoreDir', () => {
  it('ignores common heavy directories', () => {
    expect(shouldIgnoreDir('node_modules')).toBe(true);
    expect(shouldIgnoreDir('.git')).toBe(true);
    expect(shouldIgnoreDir('src')).toBe(false);
  });
});

describe('canonicalizeRoot', () => {
  it('resolves an existing directory', async () => {
    const dir = await makeFixture();
    const canonical = await canonicalizeRoot(dir);
    expect(path.isAbsolute(canonical)).toBe(true);
    expect(canonical).toBe(await canonicalizeRoot(path.join(dir, '.', 'src', '..')));
  });

  it('rejects a missing path', async () => {
    await expect(
      canonicalizeRoot('/tmp/jarvis-does-not-exist-' + Date.now()),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('rejects a file as root', async () => {
    const dir = await makeFixture();
    const file = path.join(dir, 'src', 'hello.txt');
    await expect(canonicalizeRoot(file)).rejects.toMatchObject({ code: 'not_a_directory' });
  });

  it('rejects NUL bytes', async () => {
    await expect(canonicalizeRoot('/tmp/\0evil')).rejects.toMatchObject({ code: 'invalid' });
  });
});

describe('resolveContainedPath', () => {
  it('resolves a relative path inside the root', async () => {
    const dir = await makeFixture();
    const root = await canonicalizeRoot(dir);
    const resolved = await resolveContainedPath(root, 'src/hello.txt');
    expect(resolved).toBe(path.join(root, 'src', 'hello.txt'));
    expect(toProjectRelative(root, resolved)).toBe(path.join('src', 'hello.txt'));
  });

  it('blocks ../ traversal', async () => {
    const dir = await makeFixture();
    const root = await canonicalizeRoot(dir);
    await expect(resolveContainedPath(root, '../outside')).rejects.toMatchObject({
      code: 'escape',
    });
    await expect(resolveContainedPath(root, 'src/../../outside')).rejects.toMatchObject({
      code: 'escape',
    });
  });

  it('blocks absolute paths outside the root', async () => {
    const dir = await makeFixture();
    const root = await canonicalizeRoot(dir);
    await expect(resolveContainedPath(root, '/etc/passwd')).rejects.toMatchObject({
      code: 'escape',
    });
  });

  it('allows absolute paths that canonicalize inside the root', async () => {
    const dir = await makeFixture();
    const root = await canonicalizeRoot(dir);
    const abs = path.join(root, 'src', 'hello.txt');
    await expect(resolveContainedPath(root, abs)).resolves.toBe(abs);
  });

  it('blocks symlink escapes', async () => {
    const dir = await makeFixture();
    const outside = await mkdtemp(path.join(os.tmpdir(), 'jarvis-outside-'));
    leftovers.push(outside);
    await writeFile(path.join(outside, 'secret.txt'), 'secret', 'utf8');
    await symlink(outside, path.join(dir, 'leak'));

    const root = await canonicalizeRoot(dir);
    await expect(resolveContainedPath(root, 'leak/secret.txt')).rejects.toMatchObject({
      code: 'escape',
    });
    await expect(resolveContainedPath(root, 'leak')).rejects.toMatchObject({ code: 'escape' });
  });

  it('rejects dangling symlinks as not_found when the link itself is inside root', async () => {
    const dir = await makeFixture();
    await symlink(path.join(dir, 'missing-target'), path.join(dir, 'dangling'));
    const root = await canonicalizeRoot(dir);
    await expect(resolveContainedPath(root, 'dangling')).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('rejects missing files inside the root', async () => {
    const dir = await makeFixture();
    const root = await canonicalizeRoot(dir);
    await expect(resolveContainedPath(root, 'src/nope.txt')).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('rejects empty and NUL paths', async () => {
    const dir = await makeFixture();
    const root = await canonicalizeRoot(dir);
    await expect(resolveContainedPath(root, '')).rejects.toMatchObject({ code: 'invalid' });
    await expect(resolveContainedPath(root, 'a\0b')).rejects.toMatchObject({ code: 'invalid' });
  });
});

describe('resolveCreatableContainedPath', () => {
  it('allows missing nested paths inside the root', async () => {
    const dir = await makeFixture();
    const root = await canonicalizeRoot(dir);
    const resolved = await resolveCreatableContainedPath(
      root,
      'specs/features/FEAT-001-demo/01-Context.md',
    );
    expect(resolved).toBe(path.join(root, 'specs', 'features', 'FEAT-001-demo', '01-Context.md'));
  });

  it('still blocks escapes for creatable paths', async () => {
    const dir = await makeFixture();
    const root = await canonicalizeRoot(dir);
    await expect(resolveCreatableContainedPath(root, '../outside/x')).rejects.toMatchObject({
      code: 'escape',
    });
  });
});

describe('resolveContainedFile', () => {
  it('rejects directories', async () => {
    const dir = await makeFixture();
    const root = await canonicalizeRoot(dir);
    await expect(resolveContainedFile(root, 'src')).rejects.toMatchObject({ code: 'not_a_file' });
  });
});


describe('isContained', () => {
  it('does not treat a prefix sibling as contained', () => {
    expect(isContained('/proj', '/proj-evil/x')).toBe(false);
    expect(isContained('/proj', '/proj/x')).toBe(true);
    expect(isContained('/proj', '/proj')).toBe(true);
  });
});

describe('SandboxError', () => {
  it('exposes a stable code', () => {
    const err = new SandboxError('escape', 'nope');
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('escape');
  });
});
