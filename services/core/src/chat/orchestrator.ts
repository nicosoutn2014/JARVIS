import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type {
  ChatEvent,
  ChatMessage,
  JarvisEvent,
  MemoryRecord,
  ModelProfile,
  Project,
} from '@jarvis/contracts';
import type { ModelProvider } from '@jarvis/model-gateway';
import { getProfile } from '@jarvis/model-gateway';
import type { PermissionEngine } from '@jarvis/permissions';
import { formatMemoriesForPrompt } from '@jarvis/memory';
import { listDossierEntries } from '../dossier/store.js';
import { formatDossierIndexForPrompt } from '../dossier/index-text.js';
import { resolveContainedFile } from '@jarvis/project-sandbox';
import type { CoreStore } from '../store.js';
import { getAgentDefinition } from '../harness/registry.js';
import { loadAgentPrompt } from '../agents/load.js';
import { invokeTool, listToolDeclarations } from '../tools/registry.js';
import type { ToolHarnessRuntime } from '../tools/types.js';
import { isLobbyProject, lobbyProject, LOBBY_TOOLS } from '../project/lobby.js';
import { buildPlaybookContext } from '../project/playbook.js';
import {
  appendJarvisEntry,
  buildDigInEntry,
  formatJarvisLaneForPrompt,
} from '../session-wm/memory.js';
import { extractLeakedToolCalls } from './leaked-tools.js';
import {
  buildBrainToc,
  buildLobbyContext,
  buildProjectContext,
  looksLikeAccessDenial,
  looksLikeMissingWebCapability,
  looksLikeNoInfoClaim,
  looksLikeTechnicalDump,
  looksLikeColdOpsDump,
  looksLikeVagueAnswer,
  lastAssistantOfferedWebHandoff,
  shouldNudgeProjectTools,
  conversationalNudgeMessage,
  emptyAfterToolsNudgeMessage,
  substanceNudgeMessage,
  toolNudgeMessage,
  userAffirmsHandoff,
  userAsksForWebResearch,
  warmOpsBriefNudgeMessage,
  webDelegateNudgeMessage,
} from './system-prompt.js';
import { expandBrainSearchOutput, expandSearchTextOutput } from './enrich-tools.js';
import { compactMessages, createFoldState, estimateChars, perResultCap } from './context-budget.js';
import { buildToolRoundCheckpoint } from './tool-checkpoint.js';
import { createToolDedup, dedupableToolNames } from './tool-dedup.js';
import { modelToolDefinitions } from './tool-schemas.js';

export type StreamChatEvent =
  | { type: 'status'; message: string }
  | { type: 'text.delta'; text: string }
  | Extract<
      JarvisEvent,
      | { type: 'tool.called' }
      | { type: 'tool.completed' }
      | { type: 'audit.logged' }
      | { type: 'permission.requested' }
      | { type: 'permission.resolved' }
      | { type: 'permission.receipt' }
      | { type: 'brain.node.read' }
      | { type: 'brain.indexed' }
      | { type: 'brain.invalidated' }
      | { type: 'memory.proposed' }
      | { type: 'memory.saved' }
      | { type: 'memory.updated' }
      | { type: 'memory.forgotten' }
      | { type: 'project.ready' }
      | { type: 'job.queued' }
      | { type: 'job.started' }
      | { type: 'job.completed' }
      | { type: 'job.failed' }
      | { type: 'agent.delegated' }
      | { type: 'agent.completed' }
      | { type: 'result.panel' }
      | { type: 'result.panel.clear' }
      | { type: 'context.compacted' }
    >
  | {
      type: 'model.usage';
      promptTokens?: number;
      completionTokens?: number;
      totalTokens?: number;
      latencyMs?: number;
      /**
       * Transcript size and the budget that triggers folding, both in characters.
       * They ride on `usage` rather than an event of their own so the round emits
       * no extra yield: an added yield point reorders how a chat turn and a
       * background job interleave over one provider, which is load-bearing.
       * Characters, not `numCtx`: that is nominal for cloud profiles, so a bar
       * drawn from it would sit calm while rounds were already being folded.
       */
      contextChars?: number;
      contextBudget?: number;
    }
  | { type: 'error'; code: string; message: string }
  | { type: 'done'; finishReason: string };

export interface RunChatOptions {
  /** Active project, or omit / lobby for pre-mount chat. */
  project?: Project;
  sessionId: string;
  store: CoreStore;
  provider: ModelProvider;
  profile: ModelProfile;
  userMessage: string;
  history?: ChatMessage[];
  signal: AbortSignal;
  maxToolRounds?: number;
  permissions?: PermissionEngine;
  /** When set, only these tools are advertised and enforced in invokeTool. */
  allowedTools?: readonly string[];
  /** Agent whose system prompt to load (default jarvis). */
  agentId?: string;
  /** Resolve per-agent profiles (OpenCode → local fallback). */
  resolveProfile?: (profileId: string) => ModelProfile;
  /**
   * Ephemeral voice/style instructions (language, spoken brevity). Injected as a
   * system message for this turn only — never part of the user utterance or history.
   */
  ephemeralSystem?: string;
}

function isStreamableJarvisEvent(ev: JarvisEvent): ev is Extract<StreamChatEvent, JarvisEvent> {
  return (
    ev.type === 'tool.called' ||
    ev.type === 'tool.completed' ||
    ev.type === 'audit.logged' ||
    ev.type === 'permission.requested' ||
    ev.type === 'permission.resolved' ||
    ev.type === 'permission.receipt' ||
    ev.type === 'brain.node.read' ||
    ev.type === 'brain.indexed' ||
    ev.type === 'brain.invalidated' ||
    ev.type === 'memory.proposed' ||
    ev.type === 'memory.saved' ||
    ev.type === 'memory.updated' ||
    ev.type === 'memory.forgotten' ||
    ev.type === 'project.ready' ||
    ev.type === 'job.queued' ||
    ev.type === 'job.started' ||
    ev.type === 'job.completed' ||
    ev.type === 'job.failed' ||
    ev.type === 'agent.delegated' ||
    ev.type === 'agent.completed' ||
    ev.type === 'result.panel' ||
    ev.type === 'result.panel.clear'
  );
}

function resolveTools(project: Project | undefined, agentAllowed: readonly string[], override?: readonly string[]) {
  if (override) return [...override];
  if (isLobbyProject(project)) return [...LOBBY_TOOLS];
  return [...agentAllowed];
}

/**
 * Build the brain table-of-contents system message (FEAT-100 style): a bounded
 * map of hub notes + titles by area, so the model can aim its brain_search /
 * brain_query instead of searching blind. Never includes note bodies.
 */
function brainTocMessage(store: CoreStore, project: Project): string | undefined {
  const brain = store.brain;
  if (!brain || isLobbyProject(project) || brain.stats.noteCount === 0) return undefined;
  try {
    const nodes = brain.store.listGraph({ maxNodes: 1_500 }).nodes;
    const toc = buildBrainToc(
      nodes.map((n) => ({ path: n.path, title: n.title, tags: n.tags, degree: n.degree })),
    );
    return toc === '' ? undefined : toc;
  } catch {
    // The map is a best-effort aid; never let it break a chat turn.
    return undefined;
  }
}

/**
 * Jarvis chat loop: model proposes → orchestrator executes tools → model continues.
 * Model output never executes tools. Gated tools pause for user approval.
 */
export async function* runChat(options: RunChatOptions): AsyncIterable<StreamChatEvent> {
  // File-exploration / companion dig-ins chain several tool rounds
  // (list_files → search_text → read_file / mongo_query …). Default follows the
  // agent budget (`maxSteps`); callers may override with `maxToolRounds`.
  const agentId = options.agentId ?? 'jarvis';
  const agent = getAgentDefinition(agentId);
  const maxRounds = options.maxToolRounds ?? agent.maxSteps;
  const resolveProfile =
    options.resolveProfile ??
    ((id: string): ModelProfile => {
      try {
        return getProfile(id);
      } catch {
        return options.profile;
      }
    });
  // Prefer the agent's declared profile (with runtime fallback) over process default.
  const profile = resolveProfile(agent.modelProfileId);
  const harness: ToolHarnessRuntime | undefined =
    agentId === 'jarvis'
      ? {
          provider: options.provider,
          resolveProfile,
          ...(options.permissions !== undefined
            ? { permissions: options.permissions }
            : {}),
        }
      : undefined;
  let project = options.project ?? options.store.project ?? lobbyProject();
  let allowedTools = resolveTools(project, agent.allowedTools, options.allowedTools);
  let tools = modelToolDefinitions(
    listToolDeclarations().filter((d) => allowedTools.includes(d.name)),
  );
  const prompt = loadAgentPrompt(agentId);
  let didAccessNudge = false;
  let didSubstanceNudge = false;
  let didConversationalNudge = false;
  let didEmptyAfterToolsNudge = false;
  let didWarmOpsNudge = false;
  let usedToolsThisTurn = false;
  /** Prefer speaking ops_brief.spokenOutline if the model stays silent after the tool. */
  let lastOpsBriefSpoken: string | undefined;
  const brainCtx = (() => {
    const brain = options.store.brain;
    if (!brain || isLobbyProject(project)) return undefined;
    return { brainPath: brain.brainPath, noteCount: brain.stats.noteCount };
  })();
  const foldState = createFoldState();
  const dedup = createToolDedup(dedupableToolNames(listToolDeclarations()));
  let compactedRounds = 0;
  let messages: ChatMessage[] = [
    { role: 'system', content: prompt.body },
    {
      role: 'system',
      content: isLobbyProject(project)
        ? buildLobbyContext()
        : buildProjectContext(
            project.displayName,
            project.rootPath,
            brainCtx,
            buildPlaybookContext(options.store.playbook),
            options.store.stats?.catalogText,
          ),
    },
  ];

  const initialToc = brainTocMessage(options.store, project);
  if (initialToc) messages.push({ role: 'system', content: initialToc });

  if (options.store.memory && !isLobbyProject(project)) {
    try {
      const memories = await mergeMemoriesWithRecentEpisodic(
        options.store,
        project.rootPath,
        options.userMessage,
      );
      const block = formatMemoriesForPrompt(memories);
      if (block) {
        messages.push({ role: 'system', content: block });
      }
    } catch {
      // Memory retrieval must never block chat.
    }
  }

  if (!isLobbyProject(project)) {
    try {
      const dossierEntries = await listDossierEntries(project.rootPath, {});
      const dossierBlock = formatDossierIndexForPrompt(dossierEntries);
      if (dossierBlock) {
        messages.push({ role: 'system', content: dossierBlock });
      }
    } catch {
      // Dossier index must never block chat.
    }
  }

  const sessionWmBlock = formatJarvisLaneForPrompt(options.store.sessionWorkingMemory());
  if (sessionWmBlock) {
    messages.push({ role: 'system', content: sessionWmBlock });
  }

  if (options.ephemeralSystem && options.ephemeralSystem.trim() !== '') {
    messages.push({ role: 'system', content: options.ephemeralSystem.trim() });
  }

  messages.push(...(options.history ?? []), { role: 'user', content: options.userMessage });

  yield { type: 'status', message: 'Contacting local model…' };
  const chatStarted = Date.now();

  for (let round = 0; round < maxRounds; round++) {
    if (options.signal.aborted) {
      yield { type: 'error', code: 'cancelled', message: 'Cancelled' };
      yield { type: 'done', finishReason: 'cancel' };
      return;
    }

    // If select_project mounted a workspace mid-loop, unlock full tools.
    const mounted = options.store.project;
    if (mounted && isLobbyProject(project) && !isLobbyProject(mounted)) {
      project = mounted;
      allowedTools = resolveTools(project, agent.allowedTools, options.allowedTools);
      tools = modelToolDefinitions(
        listToolDeclarations().filter((d) => allowedTools.includes(d.name)),
      );
      messages.push({
        role: 'system',
        content: buildProjectContext(
          project.displayName,
          project.rootPath,
          options.store.brain
            ? {
                brainPath: options.store.brain.brainPath,
                noteCount: options.store.brain.stats.noteCount,
              }
            : undefined,
          buildPlaybookContext(options.store.playbook),
          options.store.stats?.catalogText,
        ),
      });
      const mountToc = brainTocMessage(options.store, project);
      if (mountToc) messages.push({ role: 'system', content: mountToc });
      yield { type: 'status', message: `Project mounted: ${project.displayName}` };
    }

    const pendingToolCalls: Array<{ id: string; name: string; arguments: unknown }> = [];
    let assistantText = '';
    let reasoningContent = '';
    let finishReason = 'stop';
    const roundStarted = Date.now();
    // Size of the prompt this round actually sends, for the client's meter.
    const promptChars = estimateChars(messages);
    yield {
      type: 'status',
      message: round === 0 ? 'Generating…' : `Tool round ${round + 1}…`,
    };

    for await (const event of options.provider.chat(
      {
        profileId: profile.id,
        messages,
        tools,
        timeoutMs: profile.timeoutMs,
      },
      profile,
      { signal: options.signal },
    )) {
      if (event.type === 'text.delta') {
        // Buffer until the round finishes. If this round ends in tool_calls we
        // suppress the preamble so dig-in narration never hits the chat/TTS.
        assistantText += event.text;
        continue;
      }
      if (event.type === 'reasoning.delta') {
        // DeepSeek thinking — keep for tool-loop round-trip; never stream to UI.
        reasoningContent += event.text;
        continue;
      }
      const mapped = mapProviderEvent(event, {
        contextChars: promptChars,
        contextBudget: profile.maxContextChars,
      });
      if (mapped) yield mapped;
      if (event.type === 'tool_call') {
        pendingToolCalls.push({
          id: event.call.id,
          name: event.call.name,
          arguments: event.call.arguments,
        });
      } else if (event.type === 'done') finishReason = event.finishReason;
    }

    // Some local models emit tool calls as plain text — a bare
    // {"name":…,"arguments":…} blob or a <tool_call> block — instead of using
    // the native tool-call channel, so the provider never parses them. Recover
    // those so the call actually runs instead of being shown as the answer.
    if (pendingToolCalls.length === 0) {
      const leaked = extractLeakedToolCalls(assistantText, allowedTools);
      if (leaked.length > 0) {
        pendingToolCalls.push(...leaked);
        assistantText = '';
        finishReason = 'tool_calls';
      }
    }

    if (pendingToolCalls.length === 0) {
      // Web research: model often says “I have no browser” or asks to confirm
      // instead of calling delegate→web (especially on a second search).
      const webHandoffPending =
        userAffirmsHandoff(options.userMessage) && lastAssistantOfferedWebHandoff(messages);
      const canWebNudge =
        round === 0 &&
        !isLobbyProject(project) &&
        allowedTools.includes('delegate') &&
        (userAsksForWebResearch(options.userMessage) || webHandoffPending) &&
        (looksLikeMissingWebCapability(assistantText) ||
          webHandoffPending ||
          userAsksForWebResearch(options.userMessage)) &&
        round + 1 < maxRounds;
      if (canWebNudge) {
        messages.push({ role: 'assistant', content: assistantText });
        messages.push({
          role: 'user',
          content: webDelegateNudgeMessage(options.userMessage),
        });
        yield { type: 'status', message: 'Handing off to Web…' };
        continue;
      }

      const canNudge =
        round === 0 &&
        !isLobbyProject(project) &&
        shouldNudgeProjectTools(options.userMessage) &&
        (looksLikeAccessDenial(assistantText) || looksLikeNoInfoClaim(assistantText)) &&
        round + 1 < maxRounds;
      if (canNudge) {
        didAccessNudge = true;
        messages.push({ role: 'assistant', content: assistantText });
        messages.push({ role: 'user', content: toolNudgeMessage(options.userMessage) });
        yield { type: 'status', message: 'Retrying with tools…' };
        continue;
      }

      // After a false refusal, if the model still won't call tools, search
      // ourselves. Mirror the intended flow: the brain is a dictionary — when it
      // has notes, brain_search first (its hits point at the code). With no
      // notes, go straight to the code by listing the tree so the model can
      // then read files instead of giving up.
      const hasBrainNotes =
        !!options.store.brain && options.store.brain.stats.noteCount > 0;
      const fallbackTool = hasBrainNotes && allowedTools.includes('brain_search')
        ? 'brain_search'
        : allowedTools.includes('list_files')
          ? 'list_files'
          : undefined;
      if (
        didAccessNudge &&
        !isLobbyProject(project) &&
        fallbackTool &&
        round + 1 < maxRounds
      ) {
        didAccessNudge = false;
        const callId = randomUUID();
        const args =
          fallbackTool === 'brain_search'
            ? { query: options.userMessage, limit: 8 }
            : { path: '.', maxDepth: 3 };
        yield {
          type: 'status',
          message: fallbackTool === 'brain_search' ? 'Searching brain…' : 'Listing project files…',
        };
        messages.push({
          role: 'assistant',
          content: '',
          toolCalls: [{ id: callId, name: fallbackTool, arguments: args }],
        });
        const invoked = await invokeTool({
          toolName: fallbackTool,
          input: args,
          project,
          sessionId: options.sessionId,
          store: options.store,
          allowedTools,
          ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
          ...(harness !== undefined ? { harness } : {}),
        });
        for (const ev of invoked.events) {
          if (isStreamableJarvisEvent(ev)) yield ev;
        }
        const resultPayload =
          invoked.result.status === 'ok'
            ? await formatToolResultPayload(
                fallbackTool,
                invoked.result.output,
                project,
                options.store,
              )
            : JSON.stringify({
                status: invoked.result.status,
                error: invoked.result.error,
              });
        usedToolsThisTurn = true;
        messages.push({
          role: 'tool',
          content: truncate(resultPayload, profile.maxContextChars),
          toolCallId: callId,
          name: fallbackTool,
        });
        continue;
      }

      // After tools, never finish silent — HUD updates are not a spoken answer.
      if (usedToolsThisTurn && assistantText.trim() === '') {
        if (!didEmptyAfterToolsNudge && round + 1 < maxRounds) {
          didEmptyAfterToolsNudge = true;
          // Non-empty placeholder: OpenCode/Kimi 400 on empty assistant content.
          messages.push({ role: 'assistant', content: '(no spoken answer yet)' });
          messages.push({ role: 'user', content: emptyAfterToolsNudgeMessage() });
          yield { type: 'status', message: 'Asking for a spoken answer…' };
          continue;
        }
        // Last resort: speak ops_brief facts so voice/chat are never blank after a brief.
        if (lastOpsBriefSpoken) {
          assistantText = lastOpsBriefSpoken;
          yield { type: 'text.delta', text: assistantText };
          options.store.appendAudit({
            sessionId: options.sessionId,
            actor: 'jarvis',
            category: 'model',
            summary: 'Chat finished (ops_brief spokenOutline fallback)',
            data: {
              profileId: profile.id,
              promptVersion: `${prompt.id}@${String(prompt.version)}`,
              round: round + 1,
              roundMs: Date.now() - roundStarted,
              totalMs: Date.now() - chatStarted,
              think: profile.think,
            },
          });
          recordJarvisDigIn(options.store, options.userMessage, messages);
          yield { type: 'done', finishReason: 'stop' };
          return;
        }
      }

      // After tools, reject lazy "there is information about X" summaries once.
      if (
        usedToolsThisTurn &&
        !didSubstanceNudge &&
        looksLikeVagueAnswer(assistantText) &&
        round + 1 < maxRounds
      ) {
        didSubstanceNudge = true;
        messages.push({ role: 'assistant', content: assistantText });
        messages.push({ role: 'user', content: substanceNudgeMessage() });
        yield { type: 'status', message: 'Expanding answer…' };
        continue;
      }

      // After ops_brief, reject cold KPI dumps once — rewrite with warmth + offer.
      if (
        usedToolsThisTurn &&
        !didWarmOpsNudge &&
        lastOpsBriefSpoken !== undefined &&
        looksLikeColdOpsDump(assistantText) &&
        round + 1 < maxRounds
      ) {
        didWarmOpsNudge = true;
        messages.push({ role: 'assistant', content: assistantText });
        messages.push({ role: 'user', content: warmOpsBriefNudgeMessage() });
        yield { type: 'status', message: 'Warming up the brief…' };
        continue;
      }

      // After tools, reject long technical dumps once — rewrite as spoken prose.
      if (
        usedToolsThisTurn &&
        !didConversationalNudge &&
        looksLikeTechnicalDump(assistantText) &&
        round + 1 < maxRounds
      ) {
        didConversationalNudge = true;
        messages.push({ role: 'assistant', content: assistantText });
        messages.push({ role: 'user', content: conversationalNudgeMessage() });
        yield { type: 'status', message: 'Refining answer…' };
        continue;
      }

      if (assistantText.trim() !== '') {
        yield { type: 'text.delta', text: assistantText };
      }
      options.store.appendAudit({
        sessionId: options.sessionId,
        actor: 'jarvis',
        category: 'model',
        summary: `Chat finished (${finishReason})`,
        data: {
          profileId: profile.id,
          promptVersion: `${prompt.id}@${String(prompt.version)}`,
          round: round + 1,
          roundMs: Date.now() - roundStarted,
          totalMs: Date.now() - chatStarted,
          think: profile.think,
          contextChars: estimateChars(messages),
          compactedRounds,
        },
      });
      recordJarvisDigIn(options.store, options.userMessage, messages);
      yield { type: 'done', finishReason };
      return;
    }

    // Tool round: keep discovery silent — do not stream "let me check…" preambles.
    messages.push({
      role: 'assistant',
      content: '',
      toolCalls: pendingToolCalls.map((c) => ({
        id: c.id,
        name: c.name,
        arguments: c.arguments,
      })),
      // DeepSeek V4 requires this on assistant+tool_calls turns.
      reasoningContent,
    });

    for (const call of pendingToolCalls) {
      // Identical repeat inside this turn: replay a trimmed copy instead of
      // burning a round and re-filling the window with the same bytes.
      const cached = dedup.lookup(call.name, call.arguments);
      if (cached) {
        usedToolsThisTurn = true;
        messages.push({
          role: 'tool',
          content: cached.payload,
          toolCallId: call.id,
          name: call.name,
        });
        continue;
      }

      const buffer: StreamChatEvent[] = [];
      let wake: (() => void) | undefined;
      let finished = false;
      let invokedResult: Awaited<ReturnType<typeof invokeTool>> | undefined;

      const resultPromise = invokeTool({
        toolName: call.name,
        input: call.arguments,
        project,
        sessionId: options.sessionId,
        store: options.store,
        allowedTools,
        ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
        ...(harness !== undefined ? { harness } : {}),
        onEvent: (ev) => {
          if (isStreamableJarvisEvent(ev)) {
            buffer.push(ev);
            wake?.();
          }
        },
      }).then((r) => {
        invokedResult = r;
        finished = true;
        wake?.();
        return r;
      });

      while (!finished || buffer.length > 0) {
        if (buffer.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          wake = undefined;
          continue;
        }
        yield buffer.shift()!;
      }
      await resultPromise;
      const invoked = invokedResult!;
      const resultPayload =
        invoked.result.status === 'ok'
          ? await formatToolResultPayload(call.name, invoked.result.output, project, options.store)
          : JSON.stringify({
              status: invoked.result.status,
              error: invoked.result.error,
            });
      usedToolsThisTurn = true;
      if (call.name === 'ops_brief' && invoked.result.status === 'ok') {
        const spoken = extractOpsBriefSpoken(invoked.result.output);
        if (spoken) lastOpsBriefSpoken = spoken;
      }
      const capped = truncate(resultPayload, perResultCap(profile));
      dedup.remember(call.name, call.arguments, capped, round + 1);
      messages.push({
        role: 'tool',
        content: capped,
        toolCallId: call.id,
        name: call.name,
      });
    }

    // Fold older rounds once the transcript outgrows the window. Whole rounds
    // only — a `tool` message without its `assistant` tool_calls is an orphan
    // the gateway rejects.
    const compacted = compactMessages(messages, {
      budget: profile.maxContextChars,
      state: foldState,
    });
    if (compacted.compactedRounds > 0) {
      messages = compacted.messages;
      compactedRounds += compacted.compactedRounds;
      yield {
        type: 'context.compacted',
        rounds: compacted.compactedRounds,
        totalRounds: compactedRounds,
        contextChars: estimateChars(messages),
      };
    }

  }

  // Persist findings into working memory via streamed text (server/voice
  // appendChatTurn). Raw tool messages are turn-local and would otherwise vanish.
  const checkpoint = buildToolRoundCheckpoint({
    userMessage: options.userMessage,
    messages,
    maxRounds,
  });
  recordJarvisDigIn(options.store, options.userMessage, messages);
  yield { type: 'text.delta', text: checkpoint };
  yield {
    type: 'error',
    code: 'max_tool_rounds',
    message:
      `Stopped after ${maxRounds} tool rounds — checkpoint saved in the chat. ` +
      `Say “continue” and I’ll keep going from those findings.`,
  };
  yield { type: 'done', finishReason: 'error' };
}

function recordJarvisDigIn(
  store: CoreStore,
  userMessage: string,
  messages: readonly ChatMessage[],
): void {
  const entry = buildDigInEntry({ userMessage, messages });
  if (!entry) return;
  store.updateSessionWorkingMemory((wm) => appendJarvisEntry(wm, entry));
}

async function mergeMemoriesWithRecentEpisodic(
  store: CoreStore,
  projectRoot: string,
  query: string,
): Promise<MemoryRecord[]> {
  const memory = store.memory;
  if (!memory) return [];
  const searched = await memory.searchProject(projectRoot, query, {
    limit: 8,
    includeGlobal: true,
  });
  let recent: MemoryRecord[] = [];
  try {
    recent = await memory.listRecentEpisodic(projectRoot, 4);
  } catch {
    recent = [];
  }
  const seen = new Set<string>();
  const merged: MemoryRecord[] = [];
  for (const m of [...recent, ...searched]) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    merged.push(m);
  }
  return merged.slice(0, 10);
}

/** @internal exported for unit tests */
export function extractOpsBriefSpoken(output: unknown): string | undefined {
  if (!output || typeof output !== 'object') return undefined;
  const outline = Reflect.get(output, 'spokenOutline');
  if (typeof outline !== 'string') return undefined;
  const trimmed = outline.trim();
  if (trimmed === '') return undefined;
  if (/^skipped unsolicited/i.test(trimmed)) return undefined;
  return trimmed;
}

function mapProviderEvent(
  event: ChatEvent,
  context?: { contextChars: number; contextBudget: number },
): StreamChatEvent | null {
  switch (event.type) {
    case 'text.delta':
      return { type: 'text.delta', text: event.text };
    case 'usage':
      return {
        type: 'model.usage',
        ...(context ?? {}),
        ...(event.promptTokens !== undefined ? { promptTokens: event.promptTokens } : {}),
        ...(event.completionTokens !== undefined
          ? { completionTokens: event.completionTokens }
          : {}),
        ...(event.totalTokens !== undefined ? { totalTokens: event.totalTokens } : {}),
        ...(event.latencyMs !== undefined ? { latencyMs: event.latencyMs } : {}),
      };
    case 'error':
      return { type: 'error', code: event.code, message: event.message };
    case 'tool_call':
    case 'reasoning.delta':
    case 'done':
      return null;
    default:
      return null;
  }
}

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n…[truncated]`;
}

export { extractLeakedToolCalls } from './leaked-tools.js';

async function formatToolResultPayload(
  toolName: string,
  output: unknown,
  project: Project,
  store: CoreStore,
): Promise<string> {
  if (toolName === 'brain_search' && store.brain) {
    const stmt = store.brain.store.db.prepare('SELECT body_text AS body FROM notes WHERE id = ?');
    return expandBrainSearchOutput(output, (id) => {
      const row = stmt.get(id) as { body: string } | undefined;
      return row?.body;
    });
  }
  if (toolName === 'search_text') {
    const matches = (output as { matches?: Array<{ path: string }> })?.matches ?? [];
    const cache = new Map<string, string>();
    for (const m of matches) {
      if (cache.has(m.path)) continue;
      try {
        const abs = await resolveContainedFile(project.rootPath, m.path);
        cache.set(m.path, await readFile(abs, 'utf8'));
      } catch {
        // skip unreadable / binary / out-of-sandbox
      }
      if (cache.size >= 2) break;
    }
    return expandSearchTextOutput(output, (p) => cache.get(p));
  }
  return JSON.stringify(output);
}
