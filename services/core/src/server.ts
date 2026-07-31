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
import { createVoiceRuntime, type VoiceRuntime } from './voice/runtime.js';
import { attachVoiceWebSocket } from './voice/ws.js';
import { createTtsRuntime, type TtsRuntime } from './tts/runtime.js';
import { createMemoryRuntime } from './memory/runtime.js';
import { projectMemoryScope, sessionMemoryScope, summarizeSessionTurns } from '@jarvis/memory';
import { MemoryProposeInputSchema, type MemoryRecord } from '@jarvis/contracts';

export interface CoreServerOptions {
  port: number;
  host?: string;
  store?: CoreStore;
  model?: ModelRuntime;
  permissions?: PermissionEngine;
  voice?: VoiceRuntime;
  tts?: TtsRuntime;
  /** When true, voice/TTS stacks prefer mocks (tests). */
  forceMockVoice?: boolean;
}

export interface CoreServer {
  server: Server;
  port: number;
  store: CoreStore;
  model: ModelRuntime;
  permissions: PermissionEngine;
  voice: VoiceRuntime;
  tts: TtsRuntime;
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
  res.setHeader('access-control-allow-methods', 'GET, POST, PUT, DELETE, OPTIONS');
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
  if (!store.memory) {
    store.setMemory(await createMemoryRuntime());
  }
  const model = options.model ?? createModelRuntime();
  const permissions = options.permissions ?? createPermissionEngine();
  const tts =
    options.tts ??
    (await createTtsRuntime({
      ...(options.forceMockVoice !== undefined ? { forceMock: options.forceMockVoice } : {}),
    }));
  const voice =
    options.voice ??
    (await createVoiceRuntime({
      store,
      model,
      permissions,
      tts,
      ...(options.forceMockVoice !== undefined ? { forceMock: options.forceMockVoice } : {}),
    }));
  const startedAt = Date.now();

  const server = createServer((req, res) => {
    void handleRequest(req, res, store, model, permissions, voice, tts, startedAt);
  });

  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  const voiceWs = attachVoiceWebSocket(server, voice);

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
    voice,
    tts,
    shutdown: async (timeoutMs = 5000) => {
      await voice.shutdown();
      tts.stop();
      store.memory?.shutdown();
      await voiceWs.close();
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
  voice: VoiceRuntime,
  tts: TtsRuntime,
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
        await store.memory?.ensureProject(result.project.rootPath);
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

    if (req.method === 'GET' && pathOnly === '/v1/memory') {
      if (!store.project || !store.memory) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      await store.memory.ensureProject(store.project.rootPath);
      const scope = projectMemoryScope(store.project.rootPath);
      const includeArchived = url.includes('archived=1');
      const status = includeArchived
        ? (['active', 'pinned', 'archived'] as const)
        : (['active', 'pinned'] as const);
      const projectMemories = store.memory.project!.list({ scopes: [scope], status, limit: 100 });
      const globalMemories = store.memory.global.list({
        scopes: ['global'],
        status,
        limit: 50,
      });
      const working = store.chatHistory().map((m, i) => ({
        kind: 'working' as const,
        content: m.content,
        source: `session turn ${String(Math.floor(i / 2) + 1)} (${m.role})`,
        scope: store.session ? `session:${store.session.id}` : 'session',
      }));
      sendJson(res, 200, {
        working,
        project: projectMemories,
        global: globalMemories,
        path: store.memory.project!.indexPath,
      });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/memory/search') {
      if (!store.project || !store.memory) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const q = new URL(url, 'http://127.0.0.1').searchParams.get('q') ?? '';
      if (q.trim() === '') {
        sendJson(res, 400, { error: 'q_required' });
        return;
      }
      const hits = await store.memory.searchProject(store.project.rootPath, q, {
        limit: 20,
        includeGlobal: true,
      });
      sendJson(res, 200, { hits });
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/memory') {
      if (!store.project || !store.session || !store.memory) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const body = await readJsonBody(req);
      const parsed = MemoryProposeInputSchema.safeParse(body);
      if (!parsed.success) {
        sendJson(res, 400, { error: 'invalid_memory', message: parsed.error.message });
        return;
      }
      const input = parsed.data;
      const memory = await store.memory.saveForProject(store.project.rootPath, {
        content: input.content,
        kind: input.kind,
        source: input.source,
        confidence: input.confidence,
        sensitivity: input.sensitivity,
        status: 'active',
        ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
        sessionId: store.session.id,
        projectId: store.project.id,
      });
      const audit = store.appendAudit({
        sessionId: store.session.id,
        actor: 'user',
        category: 'memory',
        summary: `Saved ${input.kind} memory`,
        data: { id: memory.id, source: memory.source },
      });
      sendJson(res, 200, {
        memory,
        events: [
          { type: 'memory.saved', memory },
          { type: 'audit.logged', entry: audit },
        ],
      });
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/memory/summarize') {
      if (!store.project || !store.session || !store.memory) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const summary = summarizeSessionTurns(store.chatHistory());
      if (!summary) {
        sendJson(res, 400, { error: 'not_enough_history' });
        return;
      }
      const memory = await store.memory.saveForProject(store.project.rootPath, {
        content: summary,
        kind: 'episodic',
        source: `session summary ${store.session.id}`,
        confidence: 0.6,
        sensitivity: 'normal',
        status: 'active',
        sessionId: store.session.id,
        projectId: store.project.id,
        scope: sessionMemoryScope(store.session.id),
      });
      sendJson(res, 200, { memory, events: [{ type: 'memory.saved', memory }] });
      return;
    }

    const memoryIdMatch = /^\/v1\/memory\/([0-9a-f-]{36})$/i.exec(pathOnly);
    if (memoryIdMatch && store.project && store.memory) {
      const id = memoryIdMatch[1]!;
      await store.memory.ensureProject(store.project.rootPath);

      if (req.method === 'PATCH') {
        const body = (await readJsonBody(req)) as {
          content?: unknown;
          status?: unknown;
          where?: unknown;
        };
        const where = body.where === 'global' ? 'global' : 'project';
        const target = where === 'global' ? store.memory.global : store.memory.project!;
        const patch: Partial<Pick<MemoryRecord, 'content' | 'status'>> = {};
        if (typeof body.content === 'string' && body.content.trim() !== '') {
          patch.content = body.content;
        }
        if (
          body.status === 'active' ||
          body.status === 'pinned' ||
          body.status === 'archived'
        ) {
          patch.status = body.status;
        }
        const memory = target.update(id, patch);
        if (!memory) {
          sendJson(res, 404, { error: 'not_found' });
          return;
        }
        sendJson(res, 200, { memory, events: [{ type: 'memory.updated', memory }] });
        return;
      }

      if (req.method === 'DELETE') {
        const body = (await readJsonBody(req).catch(() => ({}))) as { where?: unknown };
        const where = body.where === 'global' ? 'global' : 'project';
        const target = where === 'global' ? store.memory.global : store.memory.project!;
        const ok = target.forget(id);
        if (!ok) {
          sendJson(res, 404, { error: 'not_found' });
          return;
        }
        sendJson(res, 200, { forgotten: true, id, events: [{ type: 'memory.forgotten', id }] });
        return;
      }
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

    if (req.method === 'GET' && pathOnly === '/v1/voice') {
      sendJson(res, 200, await voice.getStatus());
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/voice/start') {
      sendJson(res, 200, await voice.start());
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/voice/stop') {
      sendJson(res, 200, await voice.stop());
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/voice/sleep') {
      sendJson(res, 200, await voice.sleep());
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/voice/wake') {
      // Dev/test inject — only works when the wake provider supports inject
      // (mock). Never authorizes tools by itself.
      const body = (await readJsonBody(req)) as { keyword?: unknown };
      const keyword =
        typeof body.keyword === 'string' && body.keyword.trim() !== ''
          ? body.keyword.trim()
          : 'hey jarvis';
      voice.injectWake(keyword);
      sendJson(res, 200, await voice.getStatus());
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/tts') {
      const [config, health, voices, telemetry] = await Promise.all([
        tts.getConfig(),
        tts.health(),
        tts.voices(),
        tts.recentTelemetry(20),
      ]);
      sendJson(res, 200, { config, health, voices, telemetry });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/tts/health') {
      sendJson(res, 200, await tts.health());
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/tts/voices') {
      sendJson(res, 200, { voices: await tts.voices() });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/tts/telemetry') {
      sendJson(res, 200, { entries: await tts.recentTelemetry(100) });
      return;
    }

    if (req.method === 'PUT' && pathOnly === '/v1/tts/config') {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      try {
        const config = await tts.setConfig({
          ...(typeof body['provider'] === 'string' ? { provider: body['provider'] as never } : {}),
          ...(typeof body['voice'] === 'string' ? { voice: body['voice'] } : {}),
          ...(typeof body['speed'] === 'number' ? { speed: body['speed'] } : {}),
          ...(typeof body['baseUrl'] === 'string' ? { baseUrl: body['baseUrl'] } : {}),
        });
        sendJson(res, 200, { config });
      } catch (err: unknown) {
        sendJson(res, 400, {
          error: 'invalid_tts_config',
          message: err instanceof Error ? err.message : 'invalid',
        });
      }
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/tts/stop') {
      tts.stop();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/tts/speak') {
      const body = (await readJsonBody(req)) as {
        text?: unknown;
        voice?: unknown;
        speed?: unknown;
      };
      if (typeof body.text !== 'string' || body.text.trim() === '') {
        sendJson(res, 400, { error: 'text_required' });
        return;
      }
      res.writeHead(200, {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      const ac = new AbortController();
      // Must listen on the response: readJsonBody above already consumed `req`
      // to completion, so `req` has emitted 'close' and a listener added here
      // would never fire — leaving synthesis running for a client that hung up
      // and occupying Kokoro for the next request. Same trap as /v1/chat.
      res.on('close', () => {
        if (!res.writableEnded) ac.abort();
      });
      try {
        for await (const event of tts.speak(
          {
            text: body.text,
            ...(typeof body.voice === 'string' ? { voice: body.voice } : {}),
            ...(typeof body.speed === 'number' ? { speed: body.speed } : {}),
          },
          { signal: ac.signal },
        )) {
          if (!res.write(`${JSON.stringify(event)}\n`)) {
            await new Promise<void>((resolve) => res.once('drain', resolve));
          }
        }
      } catch (err: unknown) {
        if (!ac.signal.aborted) {
          res.write(
            `${JSON.stringify({
              type: 'tts.error',
              code: 'speak_failed',
              message: err instanceof Error ? err.message : 'tts_failed',
            })}\n`,
          );
        }
      }
      res.end();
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
