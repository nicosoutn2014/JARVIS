import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  defaultProposalFileName,
  findExistingProposalFolder,
  formatProposalDate,
  proposalFolderRel,
  resolveProposalFolder,
  slugifyProposalName,
  uniquifyFileNames,
} from './proposal-folder.js';

let root = '';

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = '';
});

describe('proposal-folder helpers', () => {
  it('slugifies names', () => {
    expect(slugifyProposalName('Experiences Business Unit')).toBe(
      'experiences-business-unit',
    );
    expect(slugifyProposalName('  Propuesta!!  ')).toBe('propuesta');
  });

  it('builds dated folder paths', () => {
    expect(proposalFolderRel(new Date('2026-08-07T12:00:00Z'), 'Experiences')).toBe(
      'specs/proposals/2026-08-07-experiences',
    );
    expect(formatProposalDate(new Date('2026-01-02T12:00:00Z'))).toBe('2026-01-02');
  });

  it('picks default filenames from panel kind', () => {
    expect(
      defaultProposalFileName({
        kind: 'mockup',
        title: 'Review screen',
        html: '<html></html>',
      }),
    ).toBe('review-screen.html');
    expect(
      defaultProposalFileName({
        kind: 'diagram',
        title: 'Checkout flow',
        source: 'flowchart TD\nA-->B',
      }),
    ).toBe('checkout-flow.mmd');
    expect(
      defaultProposalFileName({
        kind: 'markdown',
        title: 'Experiences proposal',
        body: '# hi',
      }),
    ).toBe('proposal.md');
  });

  it('reuses active binding and existing disk folders', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-proposal-folder-'));
    await mkdir(path.join(root, 'specs/proposals/2026-08-01-experiences'), {
      recursive: true,
    });

    const fromDisk = await findExistingProposalFolder(root, 'experiences');
    expect(fromDisk).toBe('specs/proposals/2026-08-01-experiences');

    const active = await resolveProposalFolder({
      projectRoot: root,
      active: {
        folder: 'specs/proposals/2026-08-07-experiences',
        slug: 'experiences',
      },
    });
    expect(active.reused).toBe(true);
    expect(active.folder).toBe('specs/proposals/2026-08-07-experiences');

    const sameSlug = await resolveProposalFolder({
      projectRoot: root,
      name: 'Experiences',
      now: new Date('2026-08-07T12:00:00Z'),
    });
    expect(sameSlug.folder).toBe('specs/proposals/2026-08-01-experiences');
    expect(sameSlug.reused).toBe(true);

    const fresh = await resolveProposalFolder({
      projectRoot: root,
      name: 'new-topic',
      now: new Date('2026-08-07T12:00:00Z'),
    });
    expect(fresh.folder).toBe('specs/proposals/2026-08-07-new-topic');
    expect(fresh.reused).toBe(false);
  });

  it('uniquifies colliding filenames', () => {
    expect(uniquifyFileNames(['a.md', 'a.md', 'b.html'])).toEqual([
      'a.md',
      'a-2.md',
      'b.html',
    ]);
  });
});
