import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverBrainCandidates, pickAutoMountBrain } from './discover.js';
import { indexBrain } from './index-brain.js';
import { parseMarkdownNote } from './parse.js';
import { resolveLinkTarget } from './resolve.js';
import { BrainStore, toFtsMatch } from './store.js';
import { brainIndexPathFor, indexKeyForProject } from './index-location.js';

const vaultRoot = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'fixtures',
  'vault',
);

describe('parseMarkdownNote', () => {
  it('extracts frontmatter, tags, headings, wikilinks, embeds, markdown links', async () => {
    const raw = await readFile(path.join(vaultRoot, 'Home.md'), 'utf8');
    const note = parseMarkdownNote('Home.md', raw);
    expect(note.title).toBe('Home');
    expect(note.aliases).toContain('Start');
    expect(note.tags).toEqual(expect.arrayContaining(['hub', 'index', 'project']));
    expect(note.links.some((l) => l.target === 'Architecture' && l.type === 'wikilink')).toBe(true);
    expect(note.links.some((l) => l.target === 'Coding Notes' && l.alias === 'coding')).toBe(true);
    expect(note.links.some((l) => l.target === 'Diagram' && l.type === 'embed')).toBe(true);
    expect(note.links.some((l) => l.target === 'folder/Deep.md' && l.heading === 'section')).toBe(
      true,
    );
    expect(note.links.some((l) => l.target === 'Missing Note')).toBe(true);
  });
});

describe('resolveLinkTarget', () => {
  const notes = [
    { id: 'Home.md', path: 'Home.md', title: 'Home', aliases: ['Start'] },
    { id: 'Architecture.md', path: 'Architecture.md', title: 'Architecture', aliases: ['arch'] },
    { id: 'Ambiguous.md', path: 'Ambiguous.md', title: 'Ambiguous', aliases: [] },
    { id: 'dup/Ambiguous.md', path: 'dup/Ambiguous.md', title: 'Ambiguous', aliases: [] },
    { id: 'folder/Deep.md', path: 'folder/Deep.md', title: 'Deep', aliases: [] },
  ];

  it('resolves exact title, alias, and relative path', () => {
    expect(resolveLinkTarget('Architecture', 'Home.md', notes).targetId).toBe('Architecture.md');
    expect(resolveLinkTarget('Start', 'Home.md', notes).targetId).toBe('Home.md');
    expect(resolveLinkTarget('Deep.md', 'folder/x.md', notes).targetId).toBe('folder/Deep.md');
    expect(resolveLinkTarget('../Architecture.md', 'folder/Deep.md', notes).targetId).toBe(
      'Architecture.md',
    );
  });

  it('marks duplicate titles as ambiguous', () => {
    const r = resolveLinkTarget('Ambiguous', 'Home.md', notes);
    expect(r.ambiguous).toBe(true);
    expect(r.broken).toBe(true);
    expect(r.targetId).toBeNull();
    expect(r.candidates).toHaveLength(2);
  });

  it('marks missing targets broken', () => {
    const r = resolveLinkTarget('Missing Note', 'Home.md', notes);
    expect(r.broken).toBe(true);
    expect(r.targetId).toBeNull();
  });
});

describe('discoverBrainCandidates', () => {
  it('finds the fixture vault via .obsidian', async () => {
    const project = path.join(vaultRoot, '..');
    const candidates = await discoverBrainCandidates(project);
    expect(candidates.some((c) => c.path === 'vault' && c.hasObsidian)).toBe(true);
  });
});

describe('indexBrain + queries', () => {
  it('indexes incrementally, finds neighbors, path, search, broken and orphans', async () => {
    const project = path.join(vaultRoot, '..');
    const store = BrainStore.openMemory();
    const first = await indexBrain({
      projectRoot: project,
      brainPath: 'vault',
      store,
    });
    expect(first.stats.noteCount).toBeGreaterThanOrEqual(9);
    expect(first.stats.brokenLinkCount).toBeGreaterThanOrEqual(1);
    expect(first.updatedNotes).toBeGreaterThan(0);

    const second = await indexBrain({
      projectRoot: project,
      brainPath: 'vault',
      store,
    });
    expect(second.skippedNotes).toBeGreaterThan(0);
    expect(second.updatedNotes).toBe(0);

    const home = store.getNode('Home.md');
    expect(home?.title).toBe('Home');
    const neigh = store.neighbors('Home.md');
    expect(neigh.outbound.length).toBeGreaterThan(0);

    const pathIds = store.shortestPath('Home.md', 'Cycle B.md');
    expect(pathIds).toEqual(expect.arrayContaining(['Home.md', 'Cycle A.md', 'Cycle B.md']));

    const hits = store.search('unicode');
    expect(hits.some((n) => n.path === 'Architecture.md')).toBe(true);

    const orphan = store.getNode('Orphan Solo.md');
    expect(orphan?.status).toBe('orphan');

    store.close();
  });
});

describe('pickAutoMountBrain', () => {
  const c = (
    path: string,
    reason: 'obsidian' | 'brain_dirname' | 'jarvis_config' | 'markdown_dense',
    score: number,
  ) => ({ path, reason, score, hasObsidian: reason === 'obsidian' });

  it('auto-mounts a lone recognizable brain', () => {
    expect(pickAutoMountBrain([c('vault', 'obsidian', 95)])?.path).toBe('vault');
    expect(pickAutoMountBrain([c('brain', 'brain_dirname', 80)])?.path).toBe('brain');
  });

  it('always honours an explicit .jarvis/project.json setting', () => {
    const picked = pickAutoMountBrain([
      c('notes', 'jarvis_config', 100),
      c('vault', 'obsidian', 99),
    ]);
    expect(picked?.path).toBe('notes');
  });

  // Mounting the wrong tree is worse than asking one question.
  it('declines when two candidates are equally plausible', () => {
    expect(pickAutoMountBrain([c('a', 'obsidian', 92), c('b', 'obsidian', 91)])).toBeUndefined();
  });

  it('auto-mounts when one candidate clearly leads', () => {
    expect(pickAutoMountBrain([c('a', 'obsidian', 100), c('b', 'brain_dirname', 80)])?.path).toBe(
      'a',
    );
  });

  // "Lots of Markdown here" is a guess, not a brain.
  it('never auto-mounts a density-only guess', () => {
    expect(pickAutoMountBrain([c('docs', 'markdown_dense', 70)])).toBeUndefined();
  });

  it('returns nothing for a project with no brain', () => {
    expect(pickAutoMountBrain([])).toBeUndefined();
  });
});

describe('index location', () => {
  const previous = process.env['JARVIS_DATA_DIR'];
  afterEach(() => {
    if (previous === undefined) delete process.env['JARVIS_DATA_DIR'];
    else process.env['JARVIS_DATA_DIR'] = previous;
  });

  // The index must not land inside the user's repository.
  it('places the index outside the project', () => {
    delete process.env['JARVIS_DATA_DIR'];
    const projectRoot = '/Users/someone/code/my-project';
    const indexPath = brainIndexPathFor(projectRoot);
    expect(indexPath.startsWith(projectRoot)).toBe(false);
    expect(indexPath.endsWith('.sqlite')).toBe(true);
    expect(indexPath).toContain('brain-index');
  });

  it('honours JARVIS_DATA_DIR', () => {
    process.env['JARVIS_DATA_DIR'] = '/tmp/jarvis-data-test';
    expect(brainIndexPathFor('/x/y').startsWith('/tmp/jarvis-data-test')).toBe(true);
  });

  // Two projects sharing a folder name must not share an index.
  it('keys distinct projects separately even with the same basename', () => {
    const a = indexKeyForProject('/Users/a/work/notes');
    const b = indexKeyForProject('/Users/b/other/notes');
    expect(a).not.toBe(b);
    expect(a.startsWith('notes-')).toBe(true);
    expect(b.startsWith('notes-')).toBe(true);
  });

  it('is stable for the same project', () => {
    expect(indexKeyForProject('/x/y/z')).toBe(indexKeyForProject('/x/y/z'));
  });
});

describe('full-text search', () => {
  // Regression: every multi-word query used to be quoted as one phrase, so a
  // natural-language question found nothing even when the words were all there.
  it('finds notes for a multi-word question', async () => {
    const project = path.join(vaultRoot, '..');
    const store = BrainStore.openMemory();
    await indexBrain({ projectRoot: project, brainPath: 'vault', store });

    const single = store.search('architecture');
    expect(single.length).toBeGreaterThan(0);

    const multi = store.search('architecture and home');
    expect(multi.length).toBeGreaterThan(0);

    // Punctuation and FTS5 operators must not blow up or silently zero out.
    for (const q of ['architecture, home!', 'home OR', 'NOT home', '"unbalanced', 'a* b(']) {
      expect(() => store.search(q)).not.toThrow();
    }
    store.close();
  });

  it('builds an OR expression with each token quoted', () => {
    expect(toFtsMatch('permisos y sandbox')).toBe('"permisos"* OR "y"* OR "sandbox"*');
    // Operators are neutralized by quoting, not by stripping the word.
    expect(toFtsMatch('NOT home')).toBe('"not"* OR "home"*');
    expect(toFtsMatch('   ')).toBeUndefined();
    expect(toFtsMatch('!!!')).toBeUndefined();
  });
});
