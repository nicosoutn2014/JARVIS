import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectSchema, type ResultPanel } from '@jarvis/contracts';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import {
  saveResultPanelTool,
  serializeResultPanelMarkdown,
} from './save-result-panel.js';
import type { CoreStore } from '../store.js';

const now = new Date().toISOString();
let root = '';

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = '';
});

function makeStore(panels: ResultPanel[] = []) {
  let active: { folder: string; slug: string } | undefined;
  return {
    sessionResultPanels: () => panels.map((p) => structuredClone(p)),
    activeProposalFolder: () => active,
    setActiveProposalFolder: (folder: string, slug: string) => {
      active = { folder, slug };
    },
    clearActiveProposalFolder: () => {
      active = undefined;
    },
    emitEvent: vi.fn(),
  } as unknown as CoreStore;
}

async function makeCtx(panels: ResultPanel[] = []) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-save-panel-'));
  root = await canonicalizeRoot(dir);
  const project = ProjectSchema.parse({
    id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
    displayName: 'fixture',
    rootPath: root,
    createdAt: now,
    selectedAt: now,
  });
  return {
    project,
    sessionId: 's1',
    store: makeStore(panels),
    signal: AbortSignal.timeout(5_000),
  };
}

describe('serializeResultPanelMarkdown', () => {
  it('wraps mermaid diagrams', () => {
    const md = serializeResultPanelMarkdown({
      kind: 'diagram',
      title: 'Flow',
      source: 'flowchart TD\n  A-->B',
    });
    expect(md).toContain('# Flow');
    expect(md).toContain('```mermaid');
    expect(md).toContain('A-->B');
    expect(md).toContain('"kind": "diagram"');
  });
});

describe('save_result_panel tool', () => {
  it('saves into sticky specs/proposals/YYYY-MM-DD-name without a path', async () => {
    const panels: ResultPanel[] = [
      {
        kind: 'markdown',
        title: 'Experiences proposal',
        body: '# Experiences\n\nFull write-up.',
      },
      {
        kind: 'mockup',
        title: 'Review screen',
        html: '<!DOCTYPE html><html><body><div>Leave a review</div></body></html>',
      },
      {
        kind: 'diagram',
        title: 'Checkout',
        source: 'sequenceDiagram\n  User->>API: pay',
      },
    ];
    const ctx = await makeCtx(panels);
    const out = await saveResultPanelTool.execute(
      { name: 'experiences-business-unit', saveAll: true },
      ctx,
    );
    expect(out.ok).toBe(true);
    expect(out.folder).toMatch(
      /^specs\/proposals\/\d{4}-\d{2}-\d{2}-experiences-business-unit$/,
    );
    expect(out.paths).toEqual(
      expect.arrayContaining([
        `${out.folder}/proposal.md`,
        `${out.folder}/review-screen.html`,
        `${out.folder}/checkout.mmd`,
      ]),
    );
    const md = await readFile(path.join(root, `${out.folder}/proposal.md`), 'utf8');
    expect(md).toContain('Full write-up');
    const html = await readFile(
      path.join(root, `${out.folder}/review-screen.html`),
      'utf8',
    );
    expect(html).toContain('Leave a review');
    expect(ctx.store.activeProposalFolder()?.folder).toBe(out.folder);
  });

  it('reuses the active proposal folder on follow-up saves', async () => {
    const first: ResultPanel = {
      kind: 'markdown',
      title: 'Experiences proposal',
      body: 'v1',
    };
    const ctx = await makeCtx([first]);
    const a = await saveResultPanelTool.execute(
      { name: 'experiences', saveAll: true },
      ctx,
    );
    expect(a.ok).toBe(true);

    const updated: ResultPanel[] = [
      { kind: 'markdown', title: 'Experiences proposal', body: 'v2' },
      {
        kind: 'mockup',
        title: 'Home',
        html: '<html><body>home</body></html>',
      },
    ];
    // Swap session panels for the follow-up.
    (ctx as { store: CoreStore }).store = makeStore(updated);
    ctx.store.setActiveProposalFolder(a.folder!, 'experiences');

    const b = await saveResultPanelTool.execute({ saveAll: true }, ctx);
    expect(b.ok).toBe(true);
    expect(b.folder).toBe(a.folder);
    const md = await readFile(path.join(root, `${b.folder}/proposal.md`), 'utf8');
    expect(md).toContain('v2');
    const html = await readFile(path.join(root, `${b.folder}/home.html`), 'utf8');
    expect(html).toContain('home');
  });

  it('still supports an explicit path override', async () => {
    const panel: ResultPanel = {
      kind: 'mockup',
      title: 'Review screen',
      html: '<!DOCTYPE html><html><body><div class="phone">Leave a review</div></body></html>',
    };
    const ctx = await makeCtx();
    const out = await saveResultPanelTool.execute(
      { path: 'specs/proposals/design-outputs/review-screen.html', panel },
      ctx,
    );
    expect(out.ok).toBe(true);
    expect(out.path).toBe('specs/proposals/design-outputs/review-screen.html');
  });

  it('rejects paths outside proposals / design-outputs', async () => {
    const ctx = await makeCtx();
    const out = await saveResultPanelTool.execute(
      {
        path: 'src/hack.md',
        panel: { kind: 'markdown', title: 'X', body: 'nope' },
      },
      ctx,
    );
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/path_not_allowed/i);
  });
});
