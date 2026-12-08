import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProjectSchema } from '@jarvis/contracts';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { gzipBytes } from '../chat/attachment-codec.js';
import { createCoreStore } from '../store.js';
import { invokeTool } from './registry.js';

const project = ProjectSchema.parse({
  id: '11111111-1111-4111-8111-111111111111',
  displayName: 'att',
  rootPath: '/tmp/att',
  selectedAt: new Date().toISOString(),
});

function rememberPdf(store: ReturnType<typeof createCoreStore>, name: string, text: string): string {
  const raw = Buffer.from(`%PDF-1.4\n${text}\n`, 'utf8');
  const id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  store.rememberAttachments([
    {
      ref: {
        id,
        name,
        mime: 'application/pdf',
        kind: 'pdf',
        bytes: raw.length,
        storedBytes: 1,
        encoding: 'gzip',
      },
      gzip: gzipBytes(raw),
    },
  ]);
  return id;
}

describe('read_attachment', () => {
  it('lists stored chat files and reads the latest by default', async () => {
    const store = createCoreStore();
    const id = rememberPdf(store, '00002-00000390 (1).pdf', 'not-a-real-pdf');
    const listed = await invokeTool({
      toolName: 'read_attachment',
      input: { action: 'list' },
      project,
      sessionId: '22222222-2222-4222-8222-222222222222',
      store,
    });
    expect(listed.result.status).toBe('ok');
    const catalog = listed.result.output as { attachments: { name: string }[] };
    expect(catalog.attachments[0]?.name).toBe('00002-00000390 (1).pdf');

    const read = await invokeTool({
      toolName: 'read_attachment',
      input: { action: 'read', name: '00002-00000390', vision: false },
      project,
      sessionId: '22222222-2222-4222-8222-222222222222',
      store,
    });
    expect(read.result.status).toBe('ok');
    const out = read.result.output as { id: string; content: string; hint: string };
    expect(out.id).toBe(id);
    expect(out.content.length).toBeGreaterThan(0);
    expect(out.hint).not.toMatch(/repo/);
    expect(store.attachmentBrief()).toMatch(/00002-00000390/);
  });

  it('does not invent a repo path when nothing is stored', async () => {
    const store = createCoreStore();
    const { result } = await invokeTool({
      toolName: 'read_attachment',
      input: { action: 'read', name: 'remito.pdf' },
      project,
      sessionId: '22222222-2222-4222-8222-222222222222',
      store,
    });
    expect(result.status).toBe('ok');
    const out = result.output as { hint: string; content?: string };
    expect(out.content).toBeUndefined();
    expect(out.hint).toMatch(/No files stored/);
  });

  it('saves original bytes into the project inbox', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-att-save-'));
    const root = await canonicalizeRoot(dir);
    const localProject = ProjectSchema.parse({
      ...project,
      rootPath: root,
    });
    const store = createCoreStore();
    rememberPdf(store, '00002-00000390 (1).pdf', 'hello-bytes');
    const { result } = await invokeTool({
      toolName: 'read_attachment',
      input: { action: 'save', name: '00002-00000390' },
      project: localProject,
      sessionId: '22222222-2222-4222-8222-222222222222',
      store,
    });
    expect(result.status).toBe('ok');
    const out = result.output as { savedPath?: string };
    expect(out.savedPath).toMatch(/data\/inbox/);
    const raw = await readFile(path.join(root, out.savedPath!), 'utf8');
    expect(raw).toContain('hello-bytes');
  });
});
