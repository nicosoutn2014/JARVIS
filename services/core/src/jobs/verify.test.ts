import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  extractReservedFolderRel,
  verifyFeatRenameIfRequested,
  verifySpecFolderWritten,
} from './verify.js';

const leftovers: string[] = [];

afterEach(async () => {
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('extractReservedFolderRel', () => {
  it('parses the reserved brief line', () => {
    expect(
      extractReservedFolderRel(
        'Reserved spec folder:\n- folder: specs/features/FEAT-109-city-filter/',
      ),
    ).toBe('specs/features/FEAT-109-city-filter');
  });
});

describe('verifySpecFolderWritten', () => {
  it('requires 01–04 style docs and Author: JARVIS in Context', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-verify-'));
    leftovers.push(root);
    const folder = path.join(root, 'specs', 'features', 'FEAT-109-x');
    await mkdir(folder, { recursive: true });
    await writeFile(
      path.join(folder, '01-Context.md'),
      '# FEAT-109\n\nAuthor: JARVIS\n\nContext here.\n',
      'utf8',
    );
    await writeFile(path.join(folder, '02-design.md'), 'b', 'utf8');
    await writeFile(path.join(folder, '03-plan.md'), 'c', 'utf8');
    await writeFile(path.join(folder, '04-tasks.md'), 'd', 'utf8');

    const ok = await verifySpecFolderWritten({
      rootPath: root,
      folderRel: 'specs/features/FEAT-109-x',
    });
    expect(ok.ok).toBe(true);

    const noAuthorRoot = await mkdtemp(path.join(os.tmpdir(), 'jarvis-verify-'));
    leftovers.push(noAuthorRoot);
    const noAuthorFolder = path.join(noAuthorRoot, 'specs', 'features', 'FIX-1-x');
    await mkdir(noAuthorFolder, { recursive: true });
    await writeFile(path.join(noAuthorFolder, '00-Context.md'), '# FIX-1\n\nNo author.\n', 'utf8');
    await writeFile(path.join(noAuthorFolder, '02-design.md'), 'b', 'utf8');
    await writeFile(path.join(noAuthorFolder, '03-plan.md'), 'c', 'utf8');
    const missingAuthor = await verifySpecFolderWritten({
      rootPath: noAuthorRoot,
      folderRel: 'specs/features/FIX-1-x',
    });
    expect(missingAuthor.ok).toBe(false);
    expect(missingAuthor.detail).toMatch(/Author: JARVIS/);

    const emptyRoot = await mkdtemp(path.join(os.tmpdir(), 'jarvis-verify-'));
    leftovers.push(emptyRoot);
    await mkdir(path.join(emptyRoot, 'specs', 'features', 'FEAT-1-empty'), { recursive: true });
    const bad = await verifySpecFolderWritten({
      rootPath: emptyRoot,
      folderRel: 'specs/features/FEAT-1-empty',
    });
    expect(bad.ok).toBe(false);
  });
});

describe('verifyFeatRenameIfRequested', () => {
  it('detects incomplete rename', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-verify-'));
    leftovers.push(root);
    const features = path.join(root, 'specs', 'features');
    await mkdir(path.join(features, 'FEAT-115-old'), { recursive: true });

    const result = await verifyFeatRenameIfRequested({
      rootPath: root,
      goal: 'Rename FEAT-115 to FEAT-109 under specs/features/',
    });
    expect(result?.ok).toBe(false);
    expect(result?.detail).toMatch(/FEAT-115/);
  });

  it('passes when old is gone and new exists', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-verify-'));
    leftovers.push(root);
    const features = path.join(root, 'specs', 'features');
    await mkdir(path.join(features, 'FEAT-109-city'), { recursive: true });

    const result = await verifyFeatRenameIfRequested({
      rootPath: root,
      goal: 'Rename the SDD spec folder from FEAT-115 to FEAT-109',
    });
    expect(result?.ok).toBe(true);
  });
});
