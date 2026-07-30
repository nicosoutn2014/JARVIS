import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import {
  createPermissionEngine,
  type PermissionDecision,
  type PermissionEngine,
} from '@jarvis/permissions';
import { isSandboxError } from '@jarvis/project-sandbox';
import { runChat } from './chat/orchestrator.js';
import { createModelRuntime, type ModelRuntime } from './chat/runtime.js';
import { listAgentDefinitions, runTask } from './harness/index.js';
import { openAndIndexBrain } from './brain/runtime.js';
import { startBrainAutoMount } from './brain/auto-mount.js';
import { inspectProject } from './inspect.js';
import { selectProject } from './project.js';
import { createCoreStore, type CoreStore } from './store.js';
import { invokeTool, listToolDeclarations } from './tools/registry.js';
import { discoverBrainCandidates } from '@jarvis/brain-index';
import { resolveContainedDirectory } from '@jarvis/project-sandbox';

export interface CoreServerOptions {
  port: number;
  host?: string;
  store?: CoreStore;
  model?: ModelRuntime;
  permissions?: PermissionEngine;
}

export interface CoreServer {
  server: Server;
  port: number;
  store: CoreStore;
  model: ModelRuntime;
  permissions: PermissionEngine;
  shutdown: (timeoutMs?: number) => Promise<void>;
}

const VERSION = '0.1.0';

function isAllowedOrigin(origin: string | undefined): boolean {
  if (origin === undefined || origin === 'null') return true;
  try {
    const url = new URL(origin);
    if (url.protocol === 'tauri:') return true;
    if (url.hostname === 'tauri.localhost') return true;
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return true;
    return false;
  } catch {
    return false;
  }
}

function applyCors(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && isAllowedOrigin(origin)) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
  } else if (origin === undefined) {
    res.setHeader('access-control-allow-origin', '*');
  }
  res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  const limit = 1024 * 1024;
  for await (const rawChunk of req) {
    const chunk: unknown = rawChunk;
    const buf =
      typeof chunk === 'string'
        ? Buffer.from(chunk)
        : Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > limit) {
      throw new Error('body_too_large');
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  if (raw.trim() === '') return {};
  return JSON.parse(raw) as unknown;
}

export async function startCoreServer(options: CoreServerOptions): Promise<CoreServer> {
  const host = options.host ?? '127.0.0.1';
  const store = options.store ?? createCoreStore();
  const model = options.model ?? createModelRuntime();
  const permissions = options.permissions ?? createPermissionEngine();
  const startedAt = Date.now();

  const server = createServer((req, res) => {
    void handleRequest(req, res, store, model, permissions, startedAt);
  });

  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, host, () => resolve());
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Core server bound to an unexpected address type');
  }

  return {
    server,
    port: address.port,
    store,
    model,
    permissions,
    shutdown: async (timeoutMs = 5000) => {
      const closed = new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      const deadline = setTimeout(() => {
        for (const socket of sockets) socket.destroy();
      }, timeoutMs);
      try {
        await closed;
      } finally {
        clearTimeout(deadline);
      }
    },
  };
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  store: CoreStore,
  model: ModelRuntime,
  permissions: PermissionEngine,
  startedAt: number,
): Promise<void> {
  applyCors(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = req.url ?? '/';
  const pathOnly = url.split('?')[0] ?? '/';

  try {
    if (req.method === 'GET' && pathOnly === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        version: VERSION,
        uptimeMs: Date.now() - startedAt,
      });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/model/health') {
      const health = await model.provider.health(model.profile);
      sendJson(res, health.ok ? 200 : 503, {
        health,
        profile: model.profile,
        profiles: model.profiles.map((p) => ({
          id: p.id,
          displayName: p.displayName,
          provider: p.provider,
        })),
      });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/project') {
      if (!store.project) {
        sendJson(res, 404, { error: 'no_project' });
        return;
      }
      sendJson(res, 200, { project: store.project, session: store.session });
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/project') {
      const body = (await readJsonBody(req)) as { path?: unknown };
      if (typeof body.path !== 'string' || body.path.trim() === '') {
        sendJson(res, 400, { error: 'path_required' });
        return;
      }
      try {
        const result = await selectProject(store, body.path);
        // A project with a brain mounts it without a second question; one
        // without a brain proceeds silently. Discovery is quick; the index
        // itself runs detached, so this does not delay the response.
        const brain = await startBrainAutoMount(store, result.project);
        sendJson(res, 200, {
          project: result.project,
          session: result.session,
          brain,
          events: result.events,
        });
      } catch (err: unknown) {
        if (isSandboxError(err)) {
          sendJson(res, 400, { error: err.code, message: err.message });
          return;
        }
        throw err;
      }
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/brain/candidates') {
      if (!store.project) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const candidates = await discoverBrainCandidates(store.project.rootPath);
      sendJson(res, 200, { candidates });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/brain') {
      if (!store.project) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      if (store.brain) {
        sendJson(res, 200, {
          // Warm graph can be ready while a background refresh still runs.
          status: store.pendingBrainPath ? 'indexing' : 'ready',
          brainPath: store.brain.brainPath,
          stats: store.brain.stats,
          project: store.project,
        });
        return;
      }
      if (store.pendingBrainPath) {
        sendJson(res, 200, {
          status: 'indexing',
          brainPath: store.pendingBrainPath,
        });
        return;
      }
      sendJson(res, 200, { status: 'none' });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/brain/graph') {
      if (!store.project) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      if (!store.brain) {
        sendJson(res, 200, {
          status: store.pendingBrainPath ? 'indexing' : 'none',
          ...(store.pendingBrainPath ? { brainPath: store.pendingBrainPath } : {}),
          nodes: [],
          edges: [],
          truncated: false,
        });
        return;
      }
      const graph = store.brain.store.listGraph();
      sendJson(res, 200, {
        status: store.pendingBrainPath ? 'indexing' : 'ready',
        brainPath: store.brain.brainPath,
        stats: store.brain.stats,
        ...graph,
      });
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/brain') {
      if (!store.project || !store.session) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const body = (await readJsonBody(req)) as { brainPath?: unknown };
      if (typeof body.brainPath !== 'string' || body.brainPath.trim() === '') {
        sendJson(res, 400, { error: 'brainPath_required' });
        return;
      }
      const brainPath = body.brainPath.trim().replaceAll('\\', '/');
      try {
        await resolveContainedDirectory(
          store.project.rootPath,
          brainPath === '.' ? '.' : brainPath,
        );
        const runtime = await openAndIndexBrain(store.project, brainPath);
        store.setBrain(runtime);
        const audit = store.appendAudit({
          sessionId: store.session.id,
          actor: 'user',
          category: 'project',
          summary: `Brain indexed at ${brainPath}`,
          data: { ...runtime.stats, ...runtime.lastPass },
        });
        sendJson(res, 200, {
          project: store.project,
          stats: runtime.stats,
          pass: runtime.lastPass,
          events: [
            { type: 'brain.indexed', stats: runtime.stats },
            { type: 'audit.logged', entry: audit },
          ],
        });
      } catch (err: unknown) {
        if (isSandboxError(err)) {
          sendJson(res, 400, { error: err.code, message: err.message });
          return;
        }
        const message = err instanceof Error ? err.message : 'brain_index_failed';
        sendJson(res, 400, { error: 'brain_index_failed', message });
      }
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/brain/reindex') {
      if (!store.project || !store.session || !store.brain) {
        sendJson(res, 409, { error: 'no_brain' });
        return;
      }
      try {
        const runtime = await openAndIndexBrain(store.project, store.brain.brainPath, {
          reuse: store.brain.store,
        });
        store.setBrain(runtime);
        const audit = store.appendAudit({
          sessionId: store.session.id,
          actor: 'user',
          category: 'project',
          summary: `Brain reindexed at ${runtime.brainPath}`,
          data: { ...runtime.stats, ...runtime.lastPass },
        });
        sendJson(res, 200, {
          stats: runtime.stats,
          pass: runtime.lastPass,
          events: [
            { type: 'brain.indexed', stats: runtime.stats },
            { type: 'audit.logged', entry: audit },
          ],
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'reindex_failed';
        sendJson(res, 400, { error: 'reindex_failed', message });
      }
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/tools') {
      sendJson(res, 200, { tools: listToolDeclarations() });
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/tools/invoke') {
      if (!store.project || !store.session) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const body = (await readJsonBody(req)) as {
        toolName?: unknown;
        input?: unknown;
        sessionId?: unknown;
      };
      if (typeof body.toolName !== 'string') {
        sendJson(res, 400, { error: 'toolName_required' });
        return;
      }
      if (typeof body.sessionId === 'string' && body.sessionId !== store.session.id) {
        sendJson(res, 400, { error: 'invalid_session' });
        return;
      }
      const sessionId = store.session.id;
      const result = await invokeTool({
        toolName: body.toolName,
        input: body.input ?? {},
        project: store.project,
        sessionId,
        store,
        permissions,
      });
      sendJson(res, 200, {
        call: result.call,
        result: result.result,
        events: result.events,
      });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/permissions/pending') {
      sendJson(res, 200, { pending: permissions.pending() });
      return;
    }

    const resolveMatch = /^\/v1\/permissions\/([^/]+)\/resolve$/.exec(pathOnly);
    if (req.method === 'POST' && resolveMatch) {
      if (!store.session) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const requestId = resolveMatch[1]!;
      const body = (await readJsonBody(req)) as { decision?: unknown };
      const allowed: PermissionDecision[] = ['approve_once', 'approve_session', 'reject', 'cancel'];
      if (
        typeof body.decision !== 'string' ||
        !allowed.includes(body.decision as PermissionDecision)
      ) {
        sendJson(res, 400, { error: 'invalid_decision' });
        return;
      }
      try {
        const outcome = permissions.resolveRequest({
          requestId,
          decision: body.decision as PermissionDecision,
          sessionId: store.session.id,
        });
        const audit = store.appendAudit({
          sessionId: store.session.id,
          actor: 'user',
          category: 'permission',
          summary: `Permission ${outcome.decision}: ${outcome.request.actionSummary}`,
          data: { requestId, decision: outcome.decision },
        });
        sendJson(res, 200, {
          request: outcome.request,
          receipt: outcome.receipt ?? null,
          decision: outcome.decision,
          events: [
            { type: 'permission.resolved', request: outcome.request },
            ...(outcome.receipt
              ? [{ type: 'permission.receipt' as const, receipt: outcome.receipt }]
              : []),
            { type: 'audit.logged', entry: audit },
          ],
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'resolve_failed';
        sendJson(res, 400, { error: 'resolve_failed', message });
      }
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/agents') {
      sendJson(res, 200, {
        agents: listAgentDefinitions().map((a) => ({
          id: a.id,
          purpose: a.purpose,
          allowedTools: a.allowedTools,
          maxSteps: a.maxSteps,
        })),
      });
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/tasks') {
      if (!store.project || !store.session) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const body = (await readJsonBody(req)) as { goal?: unknown };
      if (typeof body.goal !== 'string' || body.goal.trim() === '') {
        sendJson(res, 400, { error: 'goal_required' });
        return;
      }

      const controller = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });

      res.writeHead(200, {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });

      const goal = body.goal.trim();
      const sessionIdForTurn = store.session.id;
      let assistantText = '';
      try {
        for await (const event of runTask({
          goal,
          project: store.project,
          sessionId: store.session.id,
          store,
          provider: model.provider,
          profile: model.profile,
          signal: controller.signal,
          permissions,
        })) {
          if (event.type === 'text.delta') assistantText += event.text;
          if (controller.signal.aborted || res.writableEnded) break;
          res.write(`${JSON.stringify(event)}\n`);
        }
      } catch (err: unknown) {
        if (!res.writableEnded) {
          const message = err instanceof Error ? err.message : 'task_failed';
          res.write(`${JSON.stringify({ type: 'error', code: 'task_failed', message })}\n`);
          res.write(`${JSON.stringify({ type: 'done', finishReason: 'error' })}\n`);
        }
      } finally {
        if (controller.signal.aborted) {
          store.appendAudit({
            sessionId: sessionIdForTurn,
            actor: 'user',
            category: 'model',
            summary: 'Task cancelled by user',
            data: { partialChars: assistantText.length },
          });
        } else if (assistantText.trim() !== '') {
          store.appendChatTurn(`[task] ${goal}`, assistantText);
        }
      }
      if (!res.writableEnded) res.end();
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/chat') {
      if (!store.project || !store.session) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const body = (await readJsonBody(req)) as { message?: unknown };
      if (typeof body.message !== 'string' || body.message.trim() === '') {
        sendJson(res, 400, { error: 'message_required' });
        return;
      }

      const controller = new AbortController();
      // Must listen on the response, not the request: readJsonBody above
      // consumed `req` to completion, so `req` has already emitted 'close' and
      // a listener added here would never fire. `res` closes when the client
      // disconnects, which is what cancellation actually looks like.
      res.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });

      res.writeHead(200, {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });

      const userMessage = body.message.trim();
      // Captured before streaming: the finally below runs after the request may
      // have been torn down, and store.session could have changed by then.
      const sessionIdForTurn = store.session.id;
      let assistantText = '';
      try {
        for await (const event of runChat({
          project: store.project,
          sessionId: store.session.id,
          store,
          provider: model.provider,
          profile: model.profile,
          userMessage,
          history: store.chatHistory(),
          signal: controller.signal,
          permissions,
        })) {
          if (event.type === 'text.delta') assistantText += event.text;
          if (controller.signal.aborted || res.writableEnded) break;
          res.write(`${JSON.stringify(event)}\n`);
        }
      } catch (err: unknown) {
        if (!res.writableEnded) {
          const message = err instanceof Error ? err.message : 'chat_failed';
          res.write(`${JSON.stringify({ type: 'error', code: 'chat_failed', message })}\n`);
          res.write(`${JSON.stringify({ type: 'done', finishReason: 'error' })}\n`);
        }
      } finally {
        // In a finally so it holds however the turn ended — clean break, a
        // throw from the aborted stream, or a dead socket.
        if (controller.signal.aborted) {
          // A cancelled turn is a real event: audit it, and keep the partial
          // reply out of working memory so the next turn is not built on half
          // an answer.
          store.appendAudit({
            sessionId: sessionIdForTurn,
            actor: 'user',
            category: 'model',
            summary: 'Chat cancelled by user',
            data: { partialChars: assistantText.length },
          });
        } else {
          // Working memory: record the turn only once it produced a reply.
          store.appendChatTurn(userMessage, assistantText);
        }
      }
      if (!res.writableEnded) res.end();
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/inspect') {
      if (!store.project || !store.session) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const body = (await readJsonBody(req)) as { question?: unknown };
      const question = typeof body.question === 'string' ? body.question : '';
      try {
        const result = await inspectProject(store, question);
        sendJson(res, 200, result);
      } catch (err: unknown) {
        if (err instanceof Error && err.message === 'no_project') {
          sendJson(res, 409, { error: 'no_project' });
          return;
        }
        throw err;
      }
      return;
    }

    if (pathOnly === '/v1/chat/history') {
      if (!store.session) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      if (req.method === 'GET') {
        sendJson(res, 200, { history: store.chatHistory() });
        return;
      }
      if (req.method === 'DELETE') {
        store.clearChatHistory();
        const audit = store.appendAudit({
          sessionId: store.session.id,
          actor: 'user',
          category: 'session',
          summary: 'Cleared conversation history',
        });
        sendJson(res, 200, { history: [], events: [{ type: 'audit.logged', entry: audit }] });
        return;
      }
    }

    if (req.method === 'GET' && pathOnly === '/v1/audit') {
      sendJson(res, 200, { entries: store.recentAudit() });
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'body_too_large') {
      sendJson(res, 413, { error: 'body_too_large' });
      return;
    }
    if (err instanceof SyntaxError) {
      sendJson(res, 400, { error: 'invalid_json' });
      return;
    }
    console.error('[core] request error', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'internal' });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
