import { afterEach, describe, expect, it } from 'vitest';
import { startCoreServer, type CoreServer } from './server.js';
import { createCoreStore } from './store.js';
import { createModelRuntime } from './chat/runtime.js';
import { getProfile } from '@jarvis/model-gateway';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

let core: CoreServer | undefined;
const leftovers: string[] = [];

afterEach(async () => {
  await core?.shutdown();
  core = undefined;
  const { rm } = await import('node:fs/promises');
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

async function makeProjectDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-api-'));
  leftovers.push(dir);
  await mkdir(path.join(dir, 'docs'));
  await writeFile(path.join(dir, 'docs', 'readme.md'), '# Hello\n', 'utf8');
  return dir;
}

describe('core server', () => {
  it('serves /health on loopback', async () => {
    core = await startCoreServer({ port: 0 });
    const res = await fetch(`http://127.0.0.1:${core.port}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; version: string; uptimeMs: number };
    expect(body.status).toBe('ok');
    expect(body.uptimeMs).toBeGreaterThanOrEqual(0);
  });

  it('returns 404 for unknown routes', async () => {
    core = await startCoreServer({ port: 0 });
    const res = await fetch(`http://127.0.0.1:${core.port}/nope`);
    expect(res.status).toBe(404);
  });

  it('shuts down cleanly and stops accepting connections', async () => {
    core = await startCoreServer({ port: 0 });
    const { port } = core;
    await core.shutdown();
    core = undefined;
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
  });

  it('selects a project and serves inspect + tools', async () => {
    const dir = await makeProjectDir();
    core = await startCoreServer({
      port: 0,
      store: createCoreStore(),
      model: createModelRuntime({ providerId: 'mock', profileId: 'mock' }),
    });
    const base = `http://127.0.0.1:${core.port}`;

    const missing = await fetch(`${base}/v1/project`);
    expect(missing.status).toBe(404);

    const selected = await fetch(`${base}/v1/project`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: dir }),
    });
    expect(selected.status).toBe(200);
    const selBody = (await selected.json()) as {
      project: { displayName: string; rootPath: string };
    };
    expect(selBody.project.displayName).toBe(path.basename(dir));

    const got = await fetch(`${base}/v1/project`);
    expect(got.status).toBe(200);

    const invoke = await fetch(`${base}/v1/tools/invoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ toolName: 'list_files', input: { path: '.' } }),
    });
    expect(invoke.status).toBe(200);
    const invokeBody = (await invoke.json()) as { result: { status: string } };
    expect(invokeBody.result.status).toBe('ok');

    const chat = await fetch(`${base}/v1/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'What is this project?' }),
    });
    expect(chat.status).toBe(200);
    const ndjson = await chat.text();
    expect(ndjson).toContain('tool.called');
    expect(ndjson).toContain('"type":"done"');

    const audit = await fetch(`${base}/v1/audit`);
    expect(audit.status).toBe(200);
    const auditBody = (await audit.json()) as { entries: unknown[] };
    expect(auditBody.entries.length).toBeGreaterThan(0);
  });

  it('rejects a sessionId that does not match the active session', async () => {
    const dir = await makeProjectDir();
    core = await startCoreServer({ port: 0 });
    const base = `http://127.0.0.1:${core.port}`;
    await fetch(`${base}/v1/project`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: dir }),
    });
    const res = await fetch(`${base}/v1/tools/invoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ toolName: 'list_files', input: { path: '.' }, sessionId: 'spoofed' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid_session');
  });

  it('rejects a non-existent project path', async () => {
    core = await startCoreServer({ port: 0 });
    const res = await fetch(`http://127.0.0.1:${core.port}/v1/project`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: '/tmp/jarvis-missing-' + Date.now() }),
    });
    expect(res.status).toBe(400);
  });

  // Regression: /v1/chat used to start from scratch every time, so a spoken or
  // typed follow-up ("¿y qué más?") reached the model with no referent.
  it('carries conversation history into the next turn', async () => {
    const dir = await makeProjectDir();
    const seen: Array<Array<{ role: string; content: string }>> = [];
    const profile = getProfile('mock');
    // Capture what the provider is actually asked to complete.
    const provider = {
      id: 'capture',
      health: () =>
        Promise.resolve({
          ok: true,
          provider: 'capture',
          model: 'capture',
          checkedAt: new Date().toISOString(),
        }),
      // eslint-disable-next-line @typescript-eslint/require-await
      async *chat(request: { messages: Array<{ role: string; content: string }> }) {
        seen.push(request.messages.map((m) => ({ role: m.role, content: m.content })));
        yield { type: 'text.delta' as const, text: 'respuesta' };
        yield { type: 'done' as const, finishReason: 'stop' as const };
      },
    };

    core = await startCoreServer({
      port: 0,
      model: {
        provider,
        profile,
        profiles: [profile],
        openCodeAvailable: false,
        resolveProfile: () => profile,
      },
    });
    const base = `http://127.0.0.1:${core.port}`;
    await fetch(`${base}/v1/project`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: dir }),
    });

    const ask = async (message: string): Promise<void> => {
      const res = await fetch(`${base}/v1/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message }),
      });
      await res.text();
    };

    await ask('¿Qué hace este proyecto?');
    await ask('¿Y qué más?');

    // The second call must include the first exchange.
    const second = seen[1] ?? [];
    const contents = second.map((m) => m.content);
    expect(contents).toContain('¿Qué hace este proyecto?');
    expect(contents).toContain('respuesta');
    expect(contents).toContain('¿Y qué más?');
    // System prompts stay first so the untrusted-data rule is never displaced.
    expect(second[0]?.role).toBe('system');

    const history = (await (await fetch(`${base}/v1/chat/history`)).json()) as {
      history: unknown[];
    };
    expect(history.history).toHaveLength(4);

    const cleared = await fetch(`${base}/v1/chat/history`, { method: 'DELETE' });
    expect(cleared.status).toBe(200);
    const after = (await (await fetch(`${base}/v1/chat/history`)).json()) as { history: unknown[] };
    expect(after.history).toHaveLength(0);
  });

  it('answers CORS preflight for loopback origins', async () => {
    core = await startCoreServer({ port: 0 });
    const res = await fetch(`http://127.0.0.1:${core.port}/v1/project`, {
      method: 'OPTIONS',
      headers: { origin: 'http://127.0.0.1:5173' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5173');
  });
});
