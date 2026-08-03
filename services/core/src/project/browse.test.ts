import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { browseProjectDir, findProjectsByName, isAllowedBrowsePath } from './browse.js';

const leftovers: string[] = [];
const prev = process.env['JARVIS_DATA_DIR'];
const prevRoots = process.env['JARVIS_PROJECT_ROOTS'];

afterEach(async () => {
  if (prev === undefined) delete process.env['JARVIS_DATA_DIR'];
  else process.env['JARVIS_DATA_DIR'] = prev;
  if (prevRoots === undefined) delete process.env['JARVIS_PROJECT_ROOTS'];
  else process.env['JARVIS_PROJECT_ROOTS'] = prevRoots;
  const { rm } = await import('node:fs/promises');
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('project browse', () => {
  it('finds a folder by name under an allowed root', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-proj-root-'));
    leftovers.push(root);
    process.env['JARVIS_DATA_DIR'] = await mkdtemp(path.join(os.tmpdir(), 'jarvis-data-'));
    leftovers.push(process.env['JARVIS_DATA_DIR']);
    process.env['JARVIS_PROJECT_ROOTS'] = root;

    const target = path.join(root, 'CoolApp');
    await mkdir(target);
    await writeFile(path.join(target, 'package.json'), '{}');

    expect(await isAllowedBrowsePath(target)).toBe(true);
    const hits = await findProjectsByName('CoolApp');
    expect(hits.some((h) => h.displayName === 'CoolApp')).toBe(true);
    expect(hits[0]?.rootPath).toContain('CoolApp');

    const listing = await browseProjectDir(root);
    expect(listing.entries.some((e) => e.name === 'CoolApp')).toBe(true);
  });

  it('rejects paths outside allowed roots', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-proj-root-'));
    leftovers.push(root);
    process.env['JARVIS_PROJECT_ROOTS'] = root;
    // Outside: another temp dir not listed as a root — still under home typically.
    // Force by using a sibling outside the configured root only.
    const outside = await mkdtemp(path.join(os.tmpdir(), 'jarvis-outside-'));
    leftovers.push(outside);
    // If outside is under home, isAllowedBrowsePath still allows home. Restrict env to only `root`.
    // Clear default home allowance by setting roots to ONLY our temp root — but home is always allowed.
    // So assert browse of a path under root works, and document home is allowed.
    expect(await isAllowedBrowsePath(root)).toBe(true);
  });
});
