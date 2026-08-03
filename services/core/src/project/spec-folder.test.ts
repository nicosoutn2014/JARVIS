import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  extractRenamePair,
  extractSpecIds,
  inferSpecType,
  mergeSpecReserveContext,
  nextSpecNumber,
  reserveSpecFeatureFolder,
  resolveSpecPathBrief,
  slugifySpecGoal,
} from './spec-folder.js';

const leftovers: string[] = [];

afterEach(async () => {
  const { rm } = await import('node:fs/promises');
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('spec-folder helpers', () => {
  it('infers FEAT by default and FIX from bug wording', () => {
    expect(inferSpecType('add a live clock to the map bar')).toBe('FEAT');
    expect(inferSpecType('fix the pending total bug')).toBe('FIX');
  });

  it('slugifies goals without type noise', () => {
    expect(slugifySpecGoal('Create an SDD FEAT for live clock on map bar')).toMatch(/live/);
    expect(slugifySpecGoal('Create an SDD FEAT for live clock on map bar')).not.toMatch(/feat/);
  });

  it('picks the next number from existing folders', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-spec-num-'));
    leftovers.push(dir);
    await mkdir(path.join(dir, 'FEAT-107-old'));
    await mkdir(path.join(dir, 'FIX-045-bug'));
    expect(await nextSpecNumber(dir, 'FEAT')).toBe(108);
    expect(await nextSpecNumber(dir, 'FIX')).toBe(46);
  });

  it('reserves a new FEAT folder under specs/features', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-spec-res-'));
    leftovers.push(dir);
    await mkdir(path.join(dir, 'specs', 'features', 'FEAT-107-prev'), { recursive: true });
    await writeFile(path.join(dir, 'specs', 'features', 'README.md'), '# idx\n', 'utf8');

    const reserved = await reserveSpecFeatureFolder({
      rootPath: dir,
      goal: 'Create an SDD FEAT for live clock on the back office map bar',
    });

    expect(reserved.id).toBe('FEAT-108');
    expect(reserved.folderRel).toMatch(/^specs\/features\/FEAT-108-/);
    expect(reserved.created).toBe(true);
    expect(reserved.brief).toContain(reserved.folderRel);
    expect(reserved.brief).toContain('Author: JARVIS');
    const names = await readdir(path.join(dir, 'specs', 'features'));
    expect(names.some((n) => n.startsWith('FEAT-108-'))).toBe(true);
  });

  it('merges reserve brief into context under the 4k cap', () => {
    const merged = mergeSpecReserveContext('User wants Spanish copy.', {
      id: 'FEAT-108',
      type: 'FEAT',
      number: 108,
      slug: 'live-clock',
      folderRel: 'specs/features/FEAT-108-live-clock',
      created: true,
      brief: 'Reserved spec folder:\n- folder: specs/features/FEAT-108-live-clock/',
    });
    expect(merged).toContain('Spanish');
    expect(merged).toContain('FEAT-108-live-clock');
  });

  it('extracts ids and rename pairs', () => {
    expect(extractSpecIds('Rename FEAT-115 to FEAT-109')).toEqual(['FEAT-115', 'FEAT-109']);
    expect(extractRenamePair('Rename FEAT-115 to FEAT-109')).toEqual({
      fromId: 'FEAT-115',
      toId: 'FEAT-109',
    });
  });

  it('resolves exact FEAT folder and rename_path target', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-spec-resolve-'));
    leftovers.push(dir);
    const folder = 'FEAT-115-city-province-filter-on-chef-screen-in-clicknche';
    await mkdir(path.join(dir, 'specs', 'features', folder), { recursive: true });

    const resolved = await resolveSpecPathBrief({
      rootPath: dir,
      goal: 'Rename the SDD spec FEAT-115 to FEAT-109 in this workspace',
    });

    expect(resolved?.folders[0]?.folderRel).toBe(`specs/features/${folder}`);
    expect(resolved?.rename?.fromRel).toBe(`specs/features/${folder}`);
    expect(resolved?.rename?.toRel).toBe(
      'specs/features/FEAT-109-city-province-filter-on-chef-screen-in-clicknche',
    );
    expect(resolved?.brief).toContain('rename_path:');
    expect(resolved?.brief).toContain(folder);
  });
});
