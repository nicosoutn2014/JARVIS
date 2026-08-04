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
});
