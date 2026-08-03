import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryRecord } from '@jarvis/contracts';
import { projectMemoryScope, type MemoryStore } from '@jarvis/memory';
import { buildProjectContext } from '../chat/system-prompt.js';
import {
  buildPlaybookContext,
  extractSourceHash,
  findPinnedPlaybook,
  loadProjectPlaybook,
  parseWorkflowEntry,
  PLAYBOOK_MEMORY_SOURCE,
  projectReadyCue,
  upsertPlaybookMemory,
} from './playbook.js';

const leftovers: string[] = [];

afterEach(async () => {
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

async function tmpProject(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-playbook-'));
  leftovers.push(dir);
  return dir;
}

/** In-memory stand-in — avoids node:sqlite FTS5 (unavailable on some Node builds). */
function fakeMemoryStore(): MemoryStore {
  const rows = new Map<string, MemoryRecord>();
  const store = {
    list(options: { scopes?: readonly string[]; status?: readonly string[]; limit?: number } = {}) {
      const statuses = options.status ?? ['active', 'pinned'];
      const scopes = options.scopes;
      const limit = options.limit ?? 100;
      return [...rows.values()]
        .filter((m) => statuses.includes(m.status))
        .filter((m) => !scopes || scopes.includes(m.scope))
        .slice(0, limit);
    },
    save(input: {
      content: string;
      kind: 'episodic' | 'project' | 'global';
      source: string;
      scope: string;
      confidence: number;
      sensitivity: MemoryRecord['sensitivity'];
      status?: MemoryRecord['status'];
    }): MemoryRecord {
      const now = new Date().toISOString();
      const rec: MemoryRecord = {
        id: randomUUID(),
        kind: input.kind,
        content: input.content,
        source: input.source,
        scope: input.scope,
        confidence: input.confidence,
        sensitivity: input.sensitivity,
        status: input.status ?? 'active',
        createdAt: now,
        updatedAt: now,
      };
      rows.set(rec.id, rec);
      return rec;
    },
    update(
      id: string,
      patch: Partial<Pick<MemoryRecord, 'content' | 'source' | 'status' | 'confidence'>>,
    ): MemoryRecord | undefined {
      const cur = rows.get(id);
      if (!cur) return undefined;
      const next = {
        ...cur,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      rows.set(id, next);
      return next;
    },
    get(id: string) {
      return rows.get(id);
    },
  };
  return store as unknown as MemoryStore;
}

describe('parseWorkflowEntry', () => {
  it('reads frontmatter command + description', () => {
    const raw = `---
command: cc-spec
description: Intake a change request into SDD specs.
---

# /cc-spec
`;
    const entry = parseWorkflowEntry('workflows/cc-spec.md', raw);
    expect(entry.name).toBe('cc-spec');
    expect(entry.summary).toMatch(/Intake a change request/i);
  });

  it('falls back to Purpose section', () => {
    const raw = `# cc-implement

## Purpose

Write the code for an approved spec.

## Steps
1. Read 01-Context
`;
    const entry = parseWorkflowEntry('workflows/cc-implement.md', raw);
    expect(entry.name).toBe('cc-implement');
    expect(entry.summary).toMatch(/Write the code/i);
  });
});

describe('loadProjectPlaybook', () => {
  it('builds digest from AGENTS.md + workflows and caches in memory', async () => {
    const root = await tmpProject();
    await writeFile(
      path.join(root, 'AGENTS.md'),
      '# Click&Chef\n\nThis workspace uses SDD.\n',
      'utf8',
    );
    await mkdir(path.join(root, 'workflows'));
    await writeFile(
      path.join(root, 'workflows', 'cc-spec.md'),
      `---
command: cc-spec
description: Create SDD spec 01-04 and stop for confirmation.
---

# /cc-spec
`,
      'utf8',
    );

    const mem = fakeMemoryStore();
    const first = await loadProjectPlaybook(root, mem);
    expect(first.cache).toBe('built');
    expect(first.briefPath).toBe('AGENTS.md');
    expect(first.workflows).toHaveLength(1);
    expect(first.workflows[0]!.name).toBe('cc-spec');
    expect(first.digest).toMatch(/SDD/);
    expect(first.digest).toMatch(/cc-spec/);
    expect(first.sourceHash).toMatch(/^[a-f0-9]{16}$/);

    await upsertPlaybookMemory(mem, root, first);
    const pinned = findPinnedPlaybook(mem, root);
    expect(pinned?.status).toBe('pinned');
    expect(pinned?.source).toBe(PLAYBOOK_MEMORY_SOURCE);
    expect(pinned?.scope).toBe(projectMemoryScope(root));
    expect(extractSourceHash(pinned!.content)).toBe(first.sourceHash);

    const second = await loadProjectPlaybook(root, mem);
    expect(second.cache).toBe('hit');
    expect(second.digest).toBe(first.digest);
  });

  it('rebuilds when AGENTS.md mtime changes', async () => {
    const root = await tmpProject();
    const agents = path.join(root, 'AGENTS.md');
    await writeFile(agents, '# v1\n', 'utf8');
    const mem = fakeMemoryStore();
    const first = await loadProjectPlaybook(root, mem);
    await upsertPlaybookMemory(mem, root, first);

    await writeFile(agents, '# v2 — updated brief\n', 'utf8');
    // Ensure mtime advances on filesystems with coarse resolution.
    const future = new Date(Date.now() + 2_000);
    await utimes(agents, future, future);

    const second = await loadProjectPlaybook(root, mem);
    expect(second.cache).toBe('built');
    expect(second.sourceHash).not.toBe(first.sourceHash);
    expect(second.digest).toMatch(/updated brief/);
  });

  it('prefers JARVIS.md over AGENTS.md', async () => {
    const root = await tmpProject();
    await writeFile(path.join(root, 'AGENTS.md'), '# Agents\n', 'utf8');
    await writeFile(path.join(root, 'JARVIS.md'), '# Jarvis brief\n', 'utf8');
    const pb = await loadProjectPlaybook(root);
    expect(pb.briefPath).toBe('JARVIS.md');
    expect(pb.digest).toMatch(/Jarvis brief/);
  });

  it('honours .jarvis/project.json playbook + workflowsDir', async () => {
    const root = await tmpProject();
    await mkdir(path.join(root, '.jarvis'));
    await mkdir(path.join(root, 'play'));
    await writeFile(
      path.join(root, '.jarvis', 'project.json'),
      JSON.stringify({ playbook: 'CUSTOM.md', workflowsDir: 'play' }),
      'utf8',
    );
    await writeFile(path.join(root, 'CUSTOM.md'), '# Custom\n', 'utf8');
    await writeFile(
      path.join(root, 'play', 'do-thing.md'),
      '---\ncommand: do-thing\ndescription: Does the thing.\n---\n',
      'utf8',
    );
    const pb = await loadProjectPlaybook(root);
    expect(pb.briefPath).toBe('CUSTOM.md');
    expect(pb.workflows.map((w) => w.name)).toContain('do-thing');
  });

  it('mounts empty projects with cache none', async () => {
    const root = await tmpProject();
    const pb = await loadProjectPlaybook(root);
    expect(pb.cache).toBe('none');
    expect(pb.workflows).toHaveLength(0);
    expect(pb.briefPath).toBeUndefined();
    expect(buildPlaybookContext(pb)).toBe('');
  });
});

describe('buildPlaybookContext + project context', () => {
  it('injects playbook into project context', async () => {
    const root = await tmpProject();
    await writeFile(path.join(root, 'AGENTS.md'), 'Use SDD workflows.\n', 'utf8');
    await mkdir(path.join(root, 'workflows'));
    await writeFile(
      path.join(root, 'workflows', 'cc-spec.md'),
      '---\ncommand: cc-spec\ndescription: Spec phase.\n---\n',
      'utf8',
    );
    const pb = await loadProjectPlaybook(root);
    const ctx = buildProjectContext(
      'demo',
      root,
      undefined,
      buildPlaybookContext(pb),
    );
    expect(ctx).toMatch(/Active project: demo/);
    expect(ctx).toMatch(/Use SDD workflows/);
    expect(ctx).toMatch(/cc-spec/);
    expect(ctx).not.toMatch(/sourceHash=/);
  });
});

describe('projectReadyCue', () => {
  it('speaks Spanish when language is es, otherwise English', () => {
    expect(projectReadyCue('es')).toMatch(/proyecto cargado/i);
    expect(projectReadyCue('en')).toMatch(/Project loaded/i);
    expect(projectReadyCue(undefined)).toMatch(/Project loaded/i);
  });
});
