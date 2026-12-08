import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  pinJarvisProjectConfig,
  readJarvisProjectConfig,
  specsFeaturesDirExists,
} from './project-config.js';

const leftovers: string[] = [];

afterEach(async () => {
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('pinJarvisProjectConfig', () => {
  it('does not create .jarvis when there is nothing to pin', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-pin-empty-'));
    leftovers.push(root);
    const result = await pinJarvisProjectConfig(root, {});
    expect(result.wrote).toBe(false);
    await expect(readFile(path.join(root, '.jarvis', 'project.json'), 'utf8')).rejects.toMatchObject(
      { code: 'ENOENT' },
    );
  });

  it('pins sdd and brainPath only when those keys are absent', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-pin-add-'));
    leftovers.push(root);
    const first = await pinJarvisProjectConfig(root, { sdd: true, brainPath: 'brain' });
    expect(first).toEqual({ wrote: true, added: ['brainPath', 'sdd'] });
    const cfg = await readJarvisProjectConfig(root);
    expect(cfg).toEqual({ sdd: true, brainPath: 'brain' });

    const second = await pinJarvisProjectConfig(root, { sdd: true, brainPath: 'other' });
    expect(second.wrote).toBe(false);
    expect(await readJarvisProjectConfig(root)).toEqual({ sdd: true, brainPath: 'brain' });
  });

  it('never overwrites sdd:false or extra keys', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-pin-keep-'));
    leftovers.push(root);
    await mkdir(path.join(root, '.jarvis'), { recursive: true });
    await writeFile(
      path.join(root, '.jarvis', 'project.json'),
      JSON.stringify({ sdd: false, domain: 'other', playbook: 'NOTES.md' }, null, 2),
      'utf8',
    );
    const result = await pinJarvisProjectConfig(root, { sdd: true, brainPath: 'vault' });
    expect(result).toEqual({ wrote: true, added: ['brainPath'] });
    const raw = JSON.parse(await readFile(path.join(root, '.jarvis', 'project.json'), 'utf8')) as {
      sdd: boolean;
      domain: string;
      playbook: string;
      brainPath: string;
    };
    expect(raw.sdd).toBe(false);
    expect(raw.domain).toBe('other');
    expect(raw.playbook).toBe('NOTES.md');
    expect(raw.brainPath).toBe('vault');
  });

  it('leaves a corrupt project.json untouched', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-pin-bad-'));
    leftovers.push(root);
    await mkdir(path.join(root, '.jarvis'), { recursive: true });
    await writeFile(path.join(root, '.jarvis', 'project.json'), '{not json', 'utf8');
    const result = await pinJarvisProjectConfig(root, { sdd: true });
    expect(result.wrote).toBe(false);
    expect(await readFile(path.join(root, '.jarvis', 'project.json'), 'utf8')).toBe('{not json');
  });
});

describe('specsFeaturesDirExists', () => {
  it('is true only for a real specs/features directory', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-sdd-dir-'));
    leftovers.push(root);
    expect(await specsFeaturesDirExists(root)).toBe(false);
    await mkdir(path.join(root, 'specs', 'features'), { recursive: true });
    expect(await specsFeaturesDirExists(root)).toBe(true);
  });
});
