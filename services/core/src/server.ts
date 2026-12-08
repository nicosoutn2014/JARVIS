import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { gunzipSync } from 'node:zlib';
import type { Socket } from 'node:net';
import {
  createPermissionEngine,
  type PermissionDecision,
  type PermissionEngine,
} from '@jarvis/permissions';
import { isSandboxError } from '@jarvis/project-sandbox';
import { CHAT_BODY_MAX_BYTES } from '@jarvis/contracts';
import { languageReplyInstruction } from './agents/style.js';
import {
  attachmentBriefFromPrepared,
  describeImagesForTextModel,
  pickVisionProfile,
  mergeUserMessageWithAttachments,
  type StoredAttachment,
  parseIncomingAttachments,
  prepareChatAttachments,
} from './chat/attachments.js';
import { runChat } from './chat/orchestrator.js';
import { createModelRuntime, type ModelRuntime } from './chat/runtime.js';
import { AGENT_DISPLAY_NAMES, listAgentDefinitions, runTask } from './harness/index.js';
import { openAndIndexBrain } from './brain/runtime.js';
import { inspectProject } from './inspect.js';
import { selectProject } from './project.js';
import { finalizeProjectMount } from './project/finalize-mount.js';
import { pinJarvisProjectConfig } from './project/project-config.js';
import {
  browseProjectDir,
  findProjectsByName,
  loadProjectRecents,
  projectSearchRoots,
} from './project/browse.js';
import { createCoreStore, type CoreStore } from './store.js';
import { invokeTool, listToolDeclarations } from './tools/registry.js';
import { discoverBrainCandidates } from '@jarvis/brain-index';
import { resolveContainedDirectory } from '@jarvis/project-sandbox';
import { createVoiceRuntime, type VoiceRuntime } from './voice/runtime.js';
import { attachVoiceWebSocket } from './voice/ws.js';
import { createTtsRuntime, type TtsRuntime } from './tts/runtime.js';
import { createMemoryRuntime } from './memory/runtime.js';
import { createJobRuntime } from './jobs/runtime.js';
import { createStatsRuntime } from './stats/runtime.js';
import { createAutonomyRuntime } from './autonomy/runtime.js';
import { wireAutonomyP0Escalation } from './autonomy/escalate.js';
import { projectMemoryScope, sessionMemoryScope, summarizeSessionTurns } from '@jarvis/memory';
import { MemoryProposeInputSchema, type MemoryRecord } from '@jarvis/contracts';
import { createLanRuntime, gateLanRequest, applyLanCors, type LanRuntime } from './lan/runtime.js';
import { tryServeMobile } from './lan/static.js';
import { isLoopbackAddress, remoteAddress } from '@jarvis/lan';

export interface CoreServerOptions {
  port: number;
  host?: string;
  store?: CoreStore;
  model?: ModelRuntime;
  permissions?: PermissionEngine;
  voice?: VoiceRuntime;
  tts?: TtsRuntime;
  lan?: LanRuntime;
  /** When true, voice/TTS stacks prefer mocks (tests). */
  forceMockVoice?: boolean;
}

export interface CoreServer {
  server: Server;
  port: number;
  host: string;
  store: CoreStore;
  model: ModelRuntime;
  permissions: PermissionEngine;
  voice: VoiceRuntime;
  tts: TtsRuntime;
  lan: LanRuntime;
  shutdown: (timeoutMs?: number) => Promise<void>;
}

const VERSION = '0.1.0';

/** Opaque recent/project key for mobile — not reversible to a filesystem path. */
function mobileProjectKey(rootPath: string): string {
  return createHash('sha256').update(rootPath).digest('hex').slice(0, 24);
}

async function resolveStoredAttachment(
  store: CoreStore,
  attId: string,
  conversationId?: string,
): Promise<StoredAttachment | undefined> {
  const live = store.getAttachment(attId);
  if (live) return live;
  if (!conversationId) return undefined;
  const { getConversation } = await import('./conversations/store.js');
  const { conversationKeyForProject } = await import('./conversations/paths.js');
  const { readConversationBlob } = await import('./conversations/blobs.js');
  const saved = await getConversation(store.project, conversationId);
  const ref = saved?.messages.flatMap((m) => m.attachments ?? []).find((a) => a.id === attId);
  if (!saved || !ref) return undefined;
  return readConversationBlob(conversationKeyForProject(store.project), saved.id, ref);
}

function writeStoredAttachment(res: ServerResponse, item: StoredAttachment): void {
  const raw = gunzipSync(item.gzip);
  res.writeHead(200, {
    'content-type': item.ref.mime || 'application/octet-stream',
    'content-length': raw.length,
    'cache-control': 'private, max-age=3600',
    'content-disposition': `inline; filename="${item.ref.name.replace(/"/g, '')}"`,
  });
  res.end(raw);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage, limit = 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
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
  const lan =
    options.lan ??
    (await createLanRuntime(
      options.host !== undefined ? { host: options.host } : undefined,
    ));
  const host = lan.bindHost;
  const store = options.store ?? createCoreStore();
  if (!store.memory) {
    store.setMemory(await createMemoryRuntime());
  }
  if (!store.jobs) {
    store.setJobs(createJobRuntime(store));
  }
  if (!store.stats) {
    store.setStats(createStatsRuntime(store));
  }
  if (!store.autonomy) {
    store.setAutonomy(createAutonomyRuntime(store));
  }
  const model = options.model ?? createModelRuntime();
  const permissions = options.permissions ?? createPermissionEngine();
  const tts =
    options.tts ??
    (await createTtsRuntime({
      ...(options.forceMockVoice !== undefined ? { forceMock: options.forceMockVoice } : {}),
    }));
  store.setTts(tts);
  const voice =
    options.voice ??
    (await createVoiceRuntime({
      store,
      model,
      permissions,
      tts,
      ...(options.forceMockVoice !== undefined ? { forceMock: options.forceMockVoice } : {}),
    }));
  wireAutonomyP0Escalation({
    store,
    provider: model.provider,
    resolveProfile: (id) => model.resolveProfile(id),
    permissions,
  });
  const startedAt = Date.now();

  const server = createServer((req, res) => {
    void handleRequest(req, res, store, model, permissions, voice, tts, lan, startedAt);
  });

  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  const voiceWs = attachVoiceWebSocket(server, voice, {
    authorize: async (req) => {
      const addr = remoteAddress(req);
      if (isLoopbackAddress(addr)) return true;
      const hostHdr = req.headers.host ?? '127.0.0.1';
      const url = new URL(req.url ?? '/', `http://${hostHdr}`);
      const token = url.searchParams.get('token') ?? undefined;
      if (!token) return false;
      const device = await lan.store.authenticate(token);
      return device !== undefined;
    },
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
    host,
    store,
    model,
    permissions,
    voice,
    tts,
    lan,
    shutdown: async (timeoutMs = 5000) => {
      await voice.shutdown();
      tts.stop();
      store.stats?.shutdown();
      store.memory?.shutdown();
      store.services.shutdownAll();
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
  lan: LanRuntime,
  startedAt: number,
): Promise<void> {
  applyLanCors(req, res, lan);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = req.url ?? '/';
  const pathOnly = url.split('?')[0] ?? '/';

  try {
    const gate = await gateLanRequest(lan, req, pathOnly);
    if (!gate.ok) {
      sendJson(res, gate.status, { error: gate.error });
      return;
    }

    if (tryServeMobile(req, res, pathOnly)) {
      return;
    }

    if (req.method === 'GET' && pathOnly === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        version: VERSION,
        uptimeMs: Date.now() - startedAt,
        lan: {
          bindHost: lan.bindHost,
          mobileUrl: lan.mobileBaseUrl(
            typeof serverPortFromReq(req) === 'number' ? serverPortFromReq(req)! : 4820,
          ),
        },
      });
      return;
    }

    // --- LAN pairing / device management ---
    if (req.method === 'POST' && pathOnly === '/v1/lan/pairing') {
      // Desktop (loopback) only — gate already enforced desktop_only for non-loopback.
      const pairing = await lan.store.createPairing();
      const port = serverPortFromReq(req) ?? 4820;
      sendJson(res, 200, {
        code: pairing.code,
        expiresAt: pairing.expiresAt,
        mobileUrl: lan.mobileBaseUrl(port),
        qrPayload: `${lan.mobileBaseUrl(port)}#pair=${pairing.code}`,
      });
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/lan/pair') {
      const body = (await readJsonBody(req)) as { code?: unknown; deviceName?: unknown };
      const code = typeof body.code === 'string' ? body.code : '';
      const deviceName = typeof body.deviceName === 'string' ? body.deviceName : 'Mobile';
      const result = await lan.store.redeemPairing(code, deviceName);
      if ('error' in result) {
        sendJson(res, 400, { error: result.error });
        return;
      }
      sendJson(res, 200, {
        token: result.token,
        device: {
          id: result.device.id,
          name: result.device.name,
          expiresAt: result.device.expiresAt,
        },
      });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/lan/devices') {
      sendJson(res, 200, { devices: await lan.store.listDevices() });
      return;
    }

    const revokeMatch = /^\/v1\/lan\/devices\/([0-9a-f-]{36})$/i.exec(pathOnly);
    if (req.method === 'DELETE' && revokeMatch) {
      const ok = await lan.store.revoke(revokeMatch[1]!);
      sendJson(res, ok ? 200 : 404, ok ? { revoked: true } : { error: 'not_found' });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/mobile/status') {
      const project = store.project
        ? {
            id: store.project.id,
            displayName: store.project.displayName,
            // Intentionally omit rootPath for mobile clients.
          }
        : undefined;
      sendJson(res, 200, {
        project,
        session: store.session
          ? { id: store.session.id, status: store.session.status }
          : undefined,
        brain: store.brain
          ? { status: store.pendingBrainPath ? 'indexing' : 'ready' }
          : store.pendingBrainPath
            ? { status: 'indexing' }
            : { status: 'none' },
        device: gate.device
          ? { id: gate.device.id, name: gate.device.name }
          : undefined,
      });
      return;
    }

    // Mobile project picker — recents / name search without exposing Mac paths.
    if (req.method === 'GET' && pathOnly === '/v1/mobile/projects') {
      const recents = await loadProjectRecents();
      sendJson(res, 200, {
        projects: recents.map((r) => ({
          key: mobileProjectKey(r.rootPath),
          displayName: r.displayName,
          selectedAt: r.selectedAt,
        })),
      });
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/mobile/project') {
      const body = (await readJsonBody(req)) as { key?: unknown; name?: unknown };
      const key = typeof body.key === 'string' ? body.key.trim() : '';
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      let targetPath = '';
      if (key) {
        const recents = await loadProjectRecents();
        const hit = recents.find((r) => mobileProjectKey(r.rootPath) === key);
        if (!hit) {
          sendJson(res, 404, { error: 'project_not_found' });
          return;
        }
        targetPath = hit.rootPath;
      } else if (name) {
        const hits = await findProjectsByName(name, { limit: 10 });
        if (hits.length === 0) {
          sendJson(res, 404, { error: 'project_not_found', message: `No folder matching "${name}"` });
          return;
        }
        const best = hits[0]!;
        const second = hits[1];
        if (
          hits.length > 1 &&
          (best.score === second?.score ||
            (best.score < 100 && second && best.score - second.score < 20))
        ) {
          sendJson(res, 409, {
            error: 'ambiguous',
            matches: hits.slice(0, 5).map((h) => ({
              key: mobileProjectKey(h.rootPath),
              displayName: h.displayName,
            })),
          });
          return;
        }
        targetPath = best.rootPath;
      } else {
        sendJson(res, 400, { error: 'key_or_name_required' });
        return;
      }
      try {
        const result = await selectProject(store, targetPath);
        const finalized = await finalizeProjectMount(store, result.project, { tts });
        sendJson(res, 200, {
          project: {
            id: result.project.id,
            displayName: result.project.displayName,
          },
          session: result.session
            ? { id: result.session.id, status: result.session.status }
            : undefined,
          brain: finalized.brain,
          playbook: finalized.summary,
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

    if (req.method === 'GET' && pathOnly === '/v1/mobile/graph') {
      if (!store.brain) {
        sendJson(res, 200, { nodes: [], edges: [] });
        return;
      }
      const graph = store.brain.store.listGraph();
      // Titles only — strip filesystem paths from mobile responses.
      sendJson(res, 200, {
        nodes: graph.nodes.map((n) => ({
          id: n.id,
          title: n.title,
        })),
        edges: graph.edges
          .filter((e) => typeof e.target === 'string')
          .map((e) => ({
            source: e.source,
            target: e.target as string,
          })),
      });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/model/health') {      const health = await model.provider.health(model.profile);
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
      if (!gate.loopback) {
        sendJson(res, 200, {
          project: {
            id: store.project.id,
            displayName: store.project.displayName,
          },
          session: store.session
            ? { id: store.session.id, status: store.session.status }
            : undefined,
        });
        return;
      }
      sendJson(res, 200, { project: store.project, session: store.session });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/project/roots') {
      sendJson(res, 200, { roots: await projectSearchRoots() });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/project/recents') {
      sendJson(res, 200, { recents: await loadProjectRecents() });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/project/browse') {
      const raw = new URL(url, 'http://127.0.0.1').searchParams.get('path');
      const target =
        typeof raw === 'string' && raw.trim() !== ''
          ? raw
          : (await projectSearchRoots())[0] ?? '';
      if (target === '') {
        sendJson(res, 400, { error: 'path_required' });
        return;
      }
      try {
        sendJson(res, 200, await browseProjectDir(target));
      } catch (err: unknown) {
        const code =
          err && typeof err === 'object' && 'code' in err
            ? String((err as { code: unknown }).code)
            : 'browse_failed';
        sendJson(res, 400, {
          error: code,
          message: err instanceof Error ? err.message : 'browse_failed',
        });
      }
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
        // Brain + playbook + memory cache + ready cue. Brain indexing still
        // runs detached so selection stays snappy.
        const finalized = await finalizeProjectMount(store, result.project, { tts });
        const readyEvent = {
          type: 'project.ready' as const,
          projectId: result.project.id,
          displayName: result.project.displayName,
          playbook: finalized.summary,
        };
        sendJson(res, 200, {
          project: result.project,
          session: result.session,
          brain: finalized.brain,
          playbook: finalized.summary,
          readyCue: finalized.readyCue,
          events: [...result.events, readyEvent],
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
        void pinJarvisProjectConfig(store.project.rootPath, { brainPath }).catch(() => undefined);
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
        if (body.status === 'active' || body.status === 'pinned' || body.status === 'archived') {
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

    if (req.method === 'GET' && pathOnly === '/v1/jobs') {
      sendJson(res, 200, { jobs: store.jobs?.list() ?? [] });
      return;
    }

    if (req.method === 'POST' && /^\/v1\/jobs\/[^/]+\/cancel$/.test(pathOnly)) {
      const id = decodeURIComponent(pathOnly.slice('/v1/jobs/'.length, pathOnly.lastIndexOf('/')));
      const jobs = store.jobs;
      if (!jobs) {
        sendJson(res, 503, { error: 'jobs_unavailable' });
        return;
      }
      const existing = jobs.get(id);
      if (!existing) {
        sendJson(res, 404, { error: 'job_not_found' });
        return;
      }
      if (existing.status !== 'queued' && existing.status !== 'running') {
        sendJson(res, 409, { error: 'job_not_cancellable', status: existing.status, job: existing });
        return;
      }
      const job = jobs.cancel(id);
      sendJson(res, 200, { job });
      return;
    }

    if (req.method === 'GET' && pathOnly.startsWith('/v1/jobs/')) {
      const id = decodeURIComponent(pathOnly.slice('/v1/jobs/'.length));
      const job = store.jobs?.get(id);
      if (!job) {
        sendJson(res, 404, { error: 'job_not_found' });
        return;
      }
      sendJson(res, 200, { job });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/stats') {
      if (!store.project || !store.stats) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const view = store.stats.getView();
      sendJson(res, 200, {
        catalog: store.stats.catalogText,
        snapshot: view ?? null,
        secretsHint: '~/Library/Application Support/Jarvis/secrets/<projectKey>.env',
      });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/background-jobs') {
      if (!store.project || !store.stats) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      const jobs = [
        ...store.stats.listBackgroundJobs(),
        ...(store.autonomy?.listBackgroundJobs() ?? []),
      ];
      sendJson(res, 200, { jobs });
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/stats/collect') {
      if (!store.project || !store.stats) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      await store.stats.collectNow();
      sendJson(res, 200, { snapshot: store.stats.getView() ?? null });
      return;
    }

    if (req.method === 'POST' && pathOnly === '/v1/stats/brief') {
      if (!store.project || !store.stats) {
        sendJson(res, 409, { error: 'no_project' });
        return;
      }
      store.stats.markBriefed();
      const view = store.stats.emitBriefHud();
      sendJson(res, 200, { snapshot: view ?? null });
      return;
    }

    if (req.method === 'GET' && pathOnly === '/v1/agents') {
      sendJson(res, 200, {
        agents: listAgentDefinitions().map((a) => {
          const effective = model.resolveProfile(a.modelProfileId);
          return {
            id: a.id,
            displayName: AGENT_DISPLAY_NAMES[a.id] ?? a.id,
            purpose: a.purpose,
            modelProfileId: a.modelProfileId,
            modelDisplayName: effective.displayName,
            model: effective.model,
            provider: effective.provider,
            modelFallback: effective.id !== a.modelProfileId,
            allowedTools: a.allowedTools,
            maxSteps: a.maxSteps,
          };
        }),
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
          resolveProfile: (id) => model.resolveProfile(id),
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
      const session = store.ensureSession();
      const body = (await readJsonBody(req, CHAT_BODY_MAX_BYTES)) as {
        message?: unknown;
        attachments?: unknown;
      };
      let incoming;
      try {
        incoming = parseIncomingAttachments(body.attachments);
      } catch {
        sendJson(res, 400, { error: 'invalid_attachment' });
        return;
      }
      const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
      if (rawMessage === '' && incoming.length === 0) {
        sendJson(res, 400, { error: 'message_required' });
        return;
      }

      let prepared;
      try {
        prepared = await prepareChatAttachments(incoming);
      } catch (err: unknown) {
        const code = err instanceof Error ? err.message.split(':')[0]! : 'invalid_attachment';
        sendJson(res, 400, { error: code });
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

      if (prepared.stored.length > 0) {
        store.rememberAttachments(prepared.stored);
        res.write(
          `${JSON.stringify({
            type: 'attachments.ready',
            attachments: prepared.stored.map((item) => item.ref),
          })}\n`,
        );
      }
      let userMessage = mergeUserMessageWithAttachments(rawMessage, prepared);
      let images = prepared.images;
      let imageDescription: string | undefined;
      if (images.length > 0 && !model.profile.supportsVision) {
        res.write(`${JSON.stringify({ type: 'status', message: 'Looking at the image…' })}\n`);
        const visionProfile = pickVisionProfile((id) => model.resolveProfile(id));
        const described = await describeImagesForTextModel({
          images,
          provider: model.provider,
          ...(visionProfile !== undefined ? { visionProfile } : {}),
          signal: controller.signal,
        });
        imageDescription = described;
        userMessage = described
          ? `${userMessage}\n\n${described}`
          : `${userMessage}\n\n(Attached image(s) could not be viewed by this model.)`;
        images = [];
      }
      const attachmentBrief = attachmentBriefFromPrepared(prepared, imageDescription);
      if (attachmentBrief.trim() !== '') store.rememberAttachmentBrief(attachmentBrief);
      // Captured before streaming: the finally below runs after the request may
      // have been torn down, and store.session could have changed by then.
      const sessionIdForTurn = session.id;
      // Jarvis always replies in English (user may write in ES or EN).
      const ephemeralSystem = languageReplyInstruction();
      let assistantText = '';
      try {
        for await (const event of runChat({
          ...(store.project !== undefined ? { project: store.project } : {}),
          sessionId: session.id,
          store,
          provider: model.provider,
          profile: model.profile,
          resolveProfile: (id) => model.resolveProfile(id),
          userMessage,
          ...(images.length > 0 ? { images } : {}),
          ephemeralSystem,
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
          store.appendChatTurn(
            userMessage,
            assistantText,
            prepared.stored.map((item) => item.ref),
          );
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
        try {
          const { flushSessionEpisodicToMemory } = await import('./session-wm/flush.js');
          await flushSessionEpisodicToMemory(store);
        } catch {
          // non-fatal — still clear the chat
        }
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

    if (pathOnly === '/v1/chat/sessions') {
      const {
        saveCurrentConversation,
        listPinnedConversations,
      } = await import('./conversations/store.js');
      if (req.method === 'GET') {
        const sessions = await listPinnedConversations(store.project);
        sendJson(res, 200, { sessions });
        return;
      }
      if (req.method === 'POST') {
        store.ensureSession();
        const body = (await readJsonBody(req).catch(() => ({}))) as {
          title?: unknown;
          id?: unknown;
        };
        let title = typeof body?.title === 'string' ? body.title.trim() : '';
        const updateId =
          typeof body?.id === 'string' && body.id.trim() !== '' ? body.id.trim() : undefined;
        try {
          // Fresh pin: summarize a Recents title. Updates keep the existing title.
          if (title === '' && !updateId) {
            const { summarizeConversationTitle } = await import(
              './conversations/title-summarize.js'
            );
            title = await summarizeConversationTitle({
              provider: model.provider,
              profile: model.profile,
              messages: store.chatHistory(),
            });
          }
          const workingMemory = store.sessionWorkingMemory();
          const resultPanels = store.sessionResultPanels();
          const activeProposal = store.activeProposalFolder();
          const saved = await saveCurrentConversation({
            project: store.project,
            messages: store.chatHistory(),
            attachments: store.listAttachments(),
            ...(store.session?.id !== undefined ? { sessionId: store.session.id } : {}),
            ...(title !== '' ? { title } : {}),
            ...(updateId ? { id: updateId } : {}),
            ...(workingMemory ? { workingMemory } : {}),
            ...(resultPanels.length > 0 ? { resultPanels } : {}),
            ...(activeProposal ? { activeProposal } : {}),
          });
          const notice = updateId
            ? `Updated “${saved.title}”.`
            : `Saved and pinned as “${saved.title}”. You can reopen it from the list anytime.`;
          store.appendAssistantNotice(notice);
          store.emitEvent({
            type: 'conversation.saved',
            id: saved.id,
            title: saved.title,
          });
          const audit = store.appendAudit({
            sessionId: store.session!.id,
            actor: 'user',
            category: 'session',
            summary: updateId
              ? `Updated pinned conversation: ${saved.title}`
              : `Pinned conversation: ${saved.title}`,
            data: { id: saved.id, updated: Boolean(updateId) },
          });
          sendJson(res, 200, {
            session: saved,
            history: store.chatHistory(),
            events: [
              { type: 'conversation.saved', id: saved.id, title: saved.title },
              { type: 'audit.logged', entry: audit },
            ],
          });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'save_failed';
          const status =
            message === 'empty_conversation' || message === 'not_found' ? 400 : 500;
          sendJson(res, status, { error: message });
        }
        return;
      }
    }

    {
      const liveAtt = pathOnly.match(/^\/v1\/chat\/attachments\/([^/]+)(\/open)?$/);
      if (liveAtt && (req.method === 'GET' || req.method === 'POST')) {
        const item = await resolveStoredAttachment(store, decodeURIComponent(liveAtt[1]!));
        if (!item) {
          sendJson(res, 404, { error: 'not_found' });
          return;
        }
        if (req.method === 'POST') {
          try {
            const { openAttachmentWithSystem } = await import('./chat/open-attachment.js');
            await openAttachmentWithSystem(item);
            sendJson(res, 200, { ok: true });
          } catch (err: unknown) {
            sendJson(res, 500, {
              error: 'open_failed',
              message: err instanceof Error ? err.message : 'open_failed',
            });
          }
          return;
        }
        writeStoredAttachment(res, item);
        return;
      }
      const savedAtt = pathOnly.match(
        /^\/v1\/chat\/sessions\/([^/]+)\/attachments\/([^/]+)(\/open)?$/,
      );
      if (savedAtt && (req.method === 'GET' || req.method === 'POST')) {
        const item = await resolveStoredAttachment(
          store,
          decodeURIComponent(savedAtt[2]!),
          decodeURIComponent(savedAtt[1]!),
        );
        if (!item) {
          sendJson(res, 404, { error: 'not_found' });
          return;
        }
        if (req.method === 'POST') {
          try {
            const { openAttachmentWithSystem } = await import('./chat/open-attachment.js');
            await openAttachmentWithSystem(item);
            sendJson(res, 200, { ok: true });
          } catch (err: unknown) {
            sendJson(res, 500, {
              error: 'open_failed',
              message: err instanceof Error ? err.message : 'open_failed',
            });
          }
          return;
        }
        writeStoredAttachment(res, item);
        return;
      }
      const resumeMatch = pathOnly.match(/^\/v1\/chat\/sessions\/([^/]+)\/resume$/);
      if (req.method === 'POST' && resumeMatch) {
        const id = decodeURIComponent(resumeMatch[1]!);
        const { getConversation } = await import('./conversations/store.js');
        const saved = await getConversation(store.project, id);
        if (!saved) {
          sendJson(res, 404, { error: 'not_found' });
          return;
        }
        store.ensureSession();
        store.replaceChatHistory(saved.messages);
        const { conversationKeyForProject } = await import('./conversations/paths.js');
        const { loadConversationBlobs } = await import('./conversations/blobs.js');
        const refs = saved.messages.flatMap((m) => m.attachments ?? []);
        if (refs.length > 0) {
          store.loadAttachments(
            await loadConversationBlobs(conversationKeyForProject(store.project), saved.id, refs),
          );
        }
        if (saved.workingMemory) {
          store.setSessionWorkingMemory({
            ...saved.workingMemory,
            sessionId: store.session!.id,
            updatedAt: new Date().toISOString(),
          });
        } else {
          store.setSessionWorkingMemory(undefined);
        }
        const restoredPanels = (saved.resultPanels ?? []).map((entry) => entry.panel);
        store.setSessionResultPanels(restoredPanels);
        if (saved.activeProposal) {
          store.setActiveProposalFolder(
            saved.activeProposal.folder,
            saved.activeProposal.slug,
          );
        } else {
          store.clearActiveProposalFolder();
        }
        const {
          narrateResumeSpeech,
          fallbackResumeSpeech,
        } = await import('./conversations/resume-narrate.js');
        let ready: string;
        try {
          ready = await narrateResumeSpeech({
            provider: model.provider,
            profile: model.profile,
            title: saved.title,
            messages: saved.messages,
          });
          if (ready.trim() === '') {
            ready = fallbackResumeSpeech({
              title: saved.title,
              messages: saved.messages,
            });
          }
        } catch {
          ready = fallbackResumeSpeech({
            title: saved.title,
            messages: saved.messages,
          });
        }
        store.appendAssistantNotice(ready);
        store.emitEvent({
          type: 'conversation.resumed',
          id: saved.id,
          title: saved.title,
          ...(restoredPanels.length > 0 ? { resultPanels: restoredPanels } : {}),
        });
        store.appendAudit({
          sessionId: store.session!.id,
          actor: 'user',
          category: 'session',
          summary: `Resumed conversation: ${saved.title}`,
          data: { id: saved.id, resultPanels: restoredPanels.length },
        });
        sendJson(res, 200, {
          session: { id: saved.id, title: saved.title },
          history: store.chatHistory(),
          spokenCue: ready,
          resultPanels: restoredPanels,
        });
        return;
      }
      const deleteMatch = pathOnly.match(/^\/v1\/chat\/sessions\/([^/]+)$/);
      if (req.method === 'DELETE' && deleteMatch) {
        const id = decodeURIComponent(deleteMatch[1]!);
        const { deleteConversation } = await import('./conversations/store.js');
        const ok = await deleteConversation(store.project, id);
        if (!ok) {
          sendJson(res, 404, { error: 'not_found' });
          return;
        }
        sendJson(res, 200, { ok: true, id });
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
        // broadcast:false — HTTP NDJSON is the only consumer. If we also emit on
        // the TTS bus, a mic-on desktop would enqueue the same PCM twice (WS + HTTP).
        for await (const event of tts.speak(
          {
            text: body.text,
            ...(typeof body.voice === 'string' ? { voice: body.voice } : {}),
            ...(typeof body.speed === 'number' ? { speed: body.speed } : {}),
          },
          { signal: ac.signal, broadcast: false },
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

function serverPortFromReq(req: IncomingMessage): number | undefined {
  const host = req.headers.host;
  if (!host) return undefined;
  const idx = host.lastIndexOf(':');
  if (idx === -1) return undefined;
  const port = Number(host.slice(idx + 1));
  return Number.isInteger(port) ? port : undefined;
}
