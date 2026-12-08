import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCoreStore } from '../store.js';
import { invokeTool } from './registry.js';
import type { Project } from '@jarvis/contracts';
import { ProjectSchema } from '@jarvis/contracts';
import { canonicalizeRoot } from '@jarvis/project-sandbox';

const leftovers: string[] = [];

async function fixture(): Promise<{ root: string; project: Project; sessionId: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-tools-'));
  leftovers.push(dir);
  await mkdir(path.join(dir, 'src'));
  await writeFile(path.join(dir, 'src', 'hello.txt'), 'hello world\nfindme\n', 'utf8');
  await writeFile(path.join(dir, 'src', 'data.bin'), Buffer.from([0, 1, 2, 3, 0, 255]));
  await writeFile(path.join(dir, 'src', 'huge.txt'), 'x'.repeat(300_000), 'utf8');
  await mkdir(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
  await writeFile(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'secret-ignore', 'utf8');
  await mkdir(path.join(dir, '.git', 'objects'), { recursive: true });
  await writeFile(path.join(dir, '.git', 'objects', 'pack'), 'pack', 'utf8');

  const root = await canonicalizeRoot(dir);
  const project = ProjectSchema.parse({
    id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
    displayName: 'fixture',
    rootPath: root,
    selectedAt: new Date().toISOString(),
  });
  return { root, project, sessionId: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f' };
}

afterEach(async () => {
  const { rm } = await import('node:fs/promises');
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('list_files', () => {
  it('lists files and skips ignored dirs', async () => {
    const { project, sessionId } = await fixture();
    const store = createCoreStore();
    const { result } = await invokeTool({
      toolName: 'list_files',
      input: { path: '.', maxDepth: 3 },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('ok');
    const out = result.output as {
      entries: { path: string; type: string }[];
      ignoredDirsSkipped: number;
    };
    const paths = out.entries.map((e) => e.path);
    expect(paths).toContain(path.join('src'));
    expect(paths).toContain(path.join('src', 'hello.txt'));
    expect(paths.some((p) => p.includes('node_modules'))).toBe(false);
    expect(paths.some((p) => p.includes('.git'))).toBe(false);
    expect(out.ignoredDirsSkipped).toBeGreaterThanOrEqual(2);
  });

  it('rejects path traversal', async () => {
    const { project, sessionId } = await fixture();
    const store = createCoreStore();
    const { result, events } = await invokeTool({
      toolName: 'list_files',
      input: { path: '../' },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('error');
    expect(result.error).toMatch(/escape|project root/i);
    expect(events.some((e) => e.type === 'audit.logged' && e.entry.category === 'security')).toBe(
      true,
    );
  });
});

describe('read_file', () => {
  it('reads a text file', async () => {
    const { project, sessionId } = await fixture();
    const store = createCoreStore();
    const { result } = await invokeTool({
      toolName: 'read_file',
      input: { path: 'src/hello.txt' },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('ok');
    const out = result.output as { content: string; truncated: boolean };
    expect(out.content).toContain('hello world');
    expect(out.truncated).toBe(false);
  });

  it('extracts text from a project PDF instead of rejecting it as binary', async () => {
    const { root, project, sessionId } = await fixture();
    await writeFile(path.join(root, 'src', 'note.pdf'), helloPdf());
    const store = createCoreStore();
    const { result } = await invokeTool({
      toolName: 'read_file',
      input: { path: 'src/note.pdf' },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('ok');
    const out = result.output as { content: string };
    expect(out.content).not.toMatch(/binary_file/);
    expect(out.content.length).toBeGreaterThan(0);
  });

  it('rejects binary files', async () => {
    const { project, sessionId } = await fixture();
    const store = createCoreStore();
    const { result } = await invokeTool({
      toolName: 'read_file',
      input: { path: 'src/data.bin' },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('error');
    expect(result.error).toMatch(/binary/i);
  });

  it('truncates huge files', async () => {
    const { project, sessionId } = await fixture();
    const store = createCoreStore();
    const { result } = await invokeTool({
      toolName: 'read_file',
      input: { path: 'src/huge.txt', maxBytes: 1024 },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('ok');
    const out = result.output as { truncated: boolean; bytesRead: number };
    expect(out.truncated).toBe(true);
    expect(out.bytesRead).toBe(1024);
  });

  it('rejects missing files', async () => {
    const { project, sessionId } = await fixture();
    const store = createCoreStore();
    const { result } = await invokeTool({
      toolName: 'read_file',
      input: { path: 'src/missing.txt' },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('error');
    expect(result.error).toMatch(/not exist|not_found/i);
  });

  it('blocks symlink escape', async () => {
    const { root, project, sessionId } = await fixture();
    const outside = await mkdtemp(path.join(os.tmpdir(), 'jarvis-out-'));
    leftovers.push(outside);
    await writeFile(path.join(outside, 'secret.txt'), 'topsecret', 'utf8');
    await symlink(path.join(outside, 'secret.txt'), path.join(root, 'src', 'leak.txt'));

    const store = createCoreStore();
    const { result, events } = await invokeTool({
      toolName: 'read_file',
      input: { path: 'src/leak.txt' },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('error');
    expect(events.some((e) => e.type === 'audit.logged' && e.entry.category === 'security')).toBe(
      true,
    );
  });

  it('blocks absolute external paths', async () => {
    const { project, sessionId } = await fixture();
    const store = createCoreStore();
    const { result } = await invokeTool({
      toolName: 'read_file',
      input: { path: '/etc/passwd' },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('error');
  });
});

describe('search_text', () => {
  it('finds literal matches and skips ignored dirs', async () => {
    const { project, sessionId } = await fixture();
    const store = createCoreStore();
    const { result } = await invokeTool({
      toolName: 'search_text',
      input: { query: 'findme' },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('ok');
    const out = result.output as { matches: { path: string; line: number }[] };
    expect(out.matches.some((m) => m.path.includes('hello.txt'))).toBe(true);
    expect(out.matches.some((m) => m.path.includes('node_modules'))).toBe(false);
  });

  it('does not loop on symlink cycles inside the project', async () => {
    const { root, project, sessionId } = await fixture();
    // self -> . creates a cycle; nested -> ./src creates a second entry point.
    await symlink('.', path.join(root, 'self'));
    await symlink(path.join(root, 'src'), path.join(root, 'nested'));

    const store = createCoreStore();
    const started = Date.now();
    const { result } = await invokeTool({
      toolName: 'search_text',
      input: { query: 'findme' },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('ok');
    expect(Date.now() - started).toBeLessThan(5000);
    const out = result.output as { matches: { path: string }[] };
    expect(out.matches.some((m) => m.path.includes('hello.txt'))).toBe(true);
  });

  it('does not match inside binary files', async () => {
    const { project, sessionId } = await fixture();
    const store = createCoreStore();
    const { result } = await invokeTool({
      toolName: 'search_text',
      input: { query: '\u0000' },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('ok');
  });

  it('slash-free glob matches the filename at any depth', async () => {
    // hello.txt lives under src/, so an anchored "*.txt" used to match nothing.
    const { project, sessionId } = await fixture();
    const store = createCoreStore();
    const { result } = await invokeTool({
      toolName: 'search_text',
      input: { query: 'findme', glob: '*.txt' },
      project,
      sessionId,
      store,
    });
    expect(result.status).toBe('ok');
    const out = result.output as { matches: { path: string }[]; filesScanned: number };
    expect(out.matches.some((m) => m.path.includes('hello.txt'))).toBe(true);
    expect(out.filesScanned).toBeGreaterThan(0);
  });

  it('slashed glob anchors to a directory from the project root', async () => {
    const { project, sessionId } = await fixture();
    const store = createCoreStore();
    const hit = await invokeTool({
      toolName: 'search_text',
      input: { query: 'findme', glob: 'src/**' },
      project,
      sessionId,
      store,
    });
    expect((hit.result.output as { matches: unknown[] }).matches.length).toBeGreaterThan(0);

    const miss = await invokeTool({
      toolName: 'search_text',
      input: { query: 'findme', glob: 'nope/**' },
      project,
      sessionId,
      store,
    });
    expect((miss.result.output as { matches: unknown[] }).matches.length).toBe(0);
  });
});

function helloPdf(): Buffer {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    '4 0 obj\n<< /Length 51 >>\nstream\nBT /F1 12 Tf 20 100 Td (HelloPDF) Tj ET\nendstream\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(body.length);
    body += obj;
  }
  const xrefStart = body.length;
  let xref = `xref\n0 6\n0000000000 65535 f \n`;
  for (let i = 1; i <= 5; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `${xref}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${String(xrefStart)}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}
