import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProjectSchema } from '@jarvis/contracts';
import {
  deleteConversation,
  getConversation,
  listPinnedConversations,
  saveCurrentConversation,
} from './store.js';

describe('conversations store', () => {
  let dataDir: string;
  let prev: string | undefined;

  beforeEach(async () => {
    prev = process.env['JARVIS_DATA_DIR'];
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-conv-'));
    process.env['JARVIS_DATA_DIR'] = dataDir;
  });

  afterEach(async () => {
    if (prev === undefined) delete process.env['JARVIS_DATA_DIR'];
    else process.env['JARVIS_DATA_DIR'] = prev;
    await rm(dataDir, { recursive: true, force: true });
  });

  it('saves, lists, loads, and deletes a pinned conversation', async () => {
    const now = new Date().toISOString();
    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'fixture',
      rootPath: path.join(dataDir, 'proj'),
      createdAt: now,
      selectedAt: now,
    });

    const saved = await saveCurrentConversation({
      project,
      sessionId: '11111111-1111-4111-8111-111111111111',
      title: 'Chef funnel',
      messages: [
        { role: 'user', content: 'How do we grow chef supply?' },
        { role: 'assistant', content: 'Three levers: rescue, referral, earnings story.' },
      ],
    });
    expect(saved.title).toBe('Chef funnel');
    expect(saved.pinned).toBe(true);
    expect(saved.messages).toHaveLength(2);

    const listed = await listPinnedConversations(project);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(saved.id);

    const loaded = await getConversation(project, saved.id);
    expect(loaded?.messages[1]?.content).toMatch(/Three levers/);

    expect(await deleteConversation(project, saved.id)).toBe(true);
    expect(await listPinnedConversations(project)).toHaveLength(0);
  });

  it('rejects empty history', async () => {
    await expect(
      saveCurrentConversation({ project: undefined, messages: [] }),
    ).rejects.toThrow(/empty_conversation/);
  });

  it('round-trips session working memory on pin', async () => {
    const now = new Date().toISOString();
    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'fixture',
      rootPath: path.join(dataDir, 'proj'),
      createdAt: now,
      selectedAt: now,
    });
    const saved = await saveCurrentConversation({
      project,
      sessionId: '11111111-1111-4111-8111-111111111111',
      title: 'WM pin',
      messages: [
        { role: 'user', content: 'top chefs' },
        { role: 'assistant', content: 'Ana and Bob' },
      ],
      workingMemory: {
        sessionId: '11111111-1111-4111-8111-111111111111',
        updatedAt: now,
        jarvis: {
          entries: [
            {
              at: now,
              kind: 'dig_in',
              summary: 'Dig-in: top chefs',
              body: 'mongo_query: Ana Bob',
            },
          ],
        },
        agents: {},
      },
      resultPanels: [
        {
          kind: 'table',
          title: 'Top chefs',
          columns: ['Chef'],
          rows: [['Ana']],
        },
      ],
      activeProposal: {
        folder: 'specs/proposals/2026-08-07-experiences',
        slug: 'experiences',
      },
    });
    const loaded = await getConversation(project, saved.id);
    expect(loaded?.workingMemory?.jarvis.entries[0]?.body).toMatch(/Ana Bob/);
    expect(loaded?.resultPanels?.[0]?.panel.title).toBe('Top chefs');
    expect(loaded?.activeProposal).toEqual({
      folder: 'specs/proposals/2026-08-07-experiences',
      slug: 'experiences',
    });
  });

  it('updates an existing pin in place when id is passed', async () => {
    const now = new Date().toISOString();
    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'fixture',
      rootPath: path.join(dataDir, 'proj'),
      createdAt: now,
      selectedAt: now,
    });
    const first = await saveCurrentConversation({
      project,
      title: 'Experiences',
      messages: [
        { role: 'user', content: 'draft v1' },
        { role: 'assistant', content: 'ok v1' },
      ],
      activeProposal: {
        folder: 'specs/proposals/2026-08-07-experiences',
        slug: 'experiences',
      },
    });
    const updated = await saveCurrentConversation({
      project,
      id: first.id,
      messages: [
        { role: 'user', content: 'draft v1' },
        { role: 'assistant', content: 'ok v1' },
        { role: 'user', content: 'draft v2' },
        { role: 'assistant', content: 'ok v2' },
      ],
      activeProposal: {
        folder: 'specs/proposals/2026-08-07-experiences',
        slug: 'experiences',
      },
    });
    expect(updated.id).toBe(first.id);
    expect(updated.title).toBe('Experiences');
    expect(updated.createdAt).toBe(first.createdAt);
    expect(updated.messages).toHaveLength(4);
    expect(updated.messages.at(-1)?.content).toMatch(/v2/);

    const listed = await listPinnedConversations(project);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(first.id);
    expect(listed[0]?.messageCount).toBe(4);
  });

  it('writes gzip sidecars for pinned attachments', async () => {
    const { gzipBytes } = await import('../chat/attachment-codec.js');
    const { readConversationBlob } = await import('./blobs.js');
    const { conversationKeyForProject } = await import('./paths.js');
    const now = new Date().toISOString();
    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'fixture',
      rootPath: path.join(dataDir, 'proj'),
      createdAt: now,
      selectedAt: now,
    });
    const raw = Buffer.from('name,count\nalpha,2\n');
    const gzip = gzipBytes(raw);
    const ref = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      name: 'funnel.csv',
      mime: 'text/csv',
      kind: 'spreadsheet' as const,
      bytes: raw.length,
      storedBytes: gzip.length,
      encoding: 'gzip' as const,
    };
    const saved = await saveCurrentConversation({
      project,
      title: 'With CSV',
      messages: [
        { role: 'user', content: 'look at this', attachments: [ref] },
        { role: 'assistant', content: 'got it' },
      ],
      attachments: [{ ref, gzip }],
    });
    const loaded = await getConversation(project, saved.id);
    expect(loaded?.messages[0]?.attachments?.[0]?.name).toBe('funnel.csv');
    const blob = await readConversationBlob(
      conversationKeyForProject(project),
      saved.id,
      ref,
    );
    expect(blob?.gzip.equals(gzip)).toBe(true);

    await deleteConversation(project, saved.id);
    const gone = await readConversationBlob(
      conversationKeyForProject(project),
      saved.id,
      ref,
    );
    expect(gone).toBeUndefined();
  });
});
