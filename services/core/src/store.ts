import { randomUUID } from 'node:crypto';
import type {
  AuditEntry,
  ChatAttachmentRef,
  ChatMessage,
  JarvisEvent,
  Project,
  ResultPanel,
  Session,
  SessionWorkingMemory,
} from '@jarvis/contracts';
import type { StoredAttachment } from './chat/attachment-codec.js';
import { AuditEntrySchema, SessionSchema } from '@jarvis/contracts';
import type { BrainRuntime } from './brain/runtime.js';
import { closeBrain } from './brain/runtime.js';
import type { JobRuntime } from './jobs/runtime.js';
import type { MemoryRuntime } from './memory/runtime.js';
import { ServiceManager } from './dev/services.js';
import { LOBBY_PROJECT_ID } from './project/lobby.js';
import type { PlaybookDigest } from './project/playbook.js';
import {
  cloneSessionWorkingMemory,
  emptySessionWorkingMemory,
} from './session-wm/memory.js';
import type { StatsRuntime } from './stats/runtime.js';
import type { AutonomyRuntime } from './autonomy/runtime.js';
import type { TtsRuntime } from './tts/runtime.js';
import type { MailTriageSession } from './mail/triage.js';

const MAX_AUDIT_ENTRIES = 500;

/**
 * Working-memory bounds (master plan §8). History has to fit inside the
 * model's context window alongside the system prompt, retrieved content and
 * the reply, so it is capped by turns and by characters — oldest first.
 */
/** Paired user/assistant turns kept as working memory (research checkpoints need room). */
const MAX_HISTORY_TURNS = 16;
const MAX_HISTORY_CHARS = 14_000;
const MAX_RESULT_PANELS = 8;

export interface CoreStore {
  project: Project | undefined;
  session: Session | undefined;
  brain: BrainRuntime | undefined;
  /** Persistent memory (project + global). Working memory is chatHistory(). */
  memory: MemoryRuntime | undefined;
  /** Hot playbook digest for the mounted project (also pinned in memory). */
  playbook: PlaybookDigest | undefined;
  /** Last detected voice utterance language — drives project-ready TTS cue. */
  lastVoiceLanguage: 'es' | 'en' | undefined;
  /** Optional TTS handle (set by server) for project-ready cues. */
  tts: TtsRuntime | undefined;
  /** Background specialist jobs (async delegate). */
  jobs: JobRuntime | undefined;
  /** Project stats collectors + SQLite snapshots. */
  stats: StatsRuntime | undefined;
  /** Autonomous Tech Lead ledger + Sentry tick. */
  autonomy: AutonomyRuntime | undefined;
  /** In-memory support mail triage queue (voice ritual). */
  mailTriage: MailTriageSession | undefined;
  /** Session-scoped long-running processes (not long-term memory). */
  services: ServiceManager;
  /** Set while auto-mount index runs; cleared when ready or failed. */
  pendingBrainPath: string | undefined;
  audit: AuditEntry[];
  setProject(project: Project, session: Session): void;
  clearProject(): void;
  /** Ensure a session exists for chat/voice even with no project mounted. */
  ensureSession(): Session;
  setBrain(runtime: BrainRuntime): void;
  clearBrain(): void;
  setMemory(runtime: MemoryRuntime): void;
  setPlaybook(digest: PlaybookDigest | undefined): void;
  setLastVoiceLanguage(language: 'es' | 'en' | undefined): void;
  setTts(tts: TtsRuntime | undefined): void;
  setJobs(jobs: JobRuntime | undefined): void;
  setStats(stats: StatsRuntime | undefined): void;
  setAutonomy(autonomy: AutonomyRuntime | undefined): void;
  setMailTriage(session: MailTriageSession | undefined): void;
  setPendingBrainPath(path: string | undefined): void;
  /** Fan-out for job/TTS side-channel events (voice WS, etc.). */
  subscribeEvents(listener: (event: JarvisEvent) => void): () => void;
  emitEvent(event: JarvisEvent): void;
  /**
   * Conversation turns for the active session. Only user and assistant text is
   * kept — tool calls and their results are evidence for one turn; dig-in
   * evidence lives in {@link sessionWorkingMemory} lanes instead.
   */
  chatHistory(): ChatMessage[];
  appendChatTurn(
    userMessage: string,
    assistantText: string,
    attachments?: ChatAttachmentRef[],
  ): void;
  rememberAttachments(items: StoredAttachment[]): void;
  getAttachment(id: string): StoredAttachment | undefined;
  listAttachments(): StoredAttachment[];
  loadAttachments(items: StoredAttachment[]): void;
  /** Last attached-file extract for this session (text + vision describe). */
  rememberAttachmentBrief(text: string): void;
  attachmentBrief(): string | undefined;
  /**
   * Persist the user half of a voice turn as soon as STT commits, so the chat
   * rail can refresh before the assistant answers. Pair with
   * {@link appendAssistantNotice} (or drop via {@link dropTrailingUnansweredUser}).
   */
  appendUserMessage(userMessage: string): void;
  /** Remove a trailing user message with no assistant reply (empty/cancelled turn). */
  dropTrailingUnansweredUser(): void;
  /** Assistant-only notice (async job completion) — no synthetic user turn. */
  appendAssistantNotice(text: string): void;
  /**
   * Replace working memory (e.g. resume a pinned conversation). Keeps only
   * user/assistant text; caps at 40 messages so a saved thread can be fuller
   * than the usual trim until the next append.
   */
  replaceChatHistory(messages: ChatMessage[]): void;
  clearChatHistory(): void;
  /** Hierarchical session WM (Jarvis lane + per-specialist lanes). */
  sessionWorkingMemory(): SessionWorkingMemory | undefined;
  setSessionWorkingMemory(wm: SessionWorkingMemory | undefined): void;
  /** Ensure a WM shell exists for the active session id. */
  ensureSessionWorkingMemory(): SessionWorkingMemory;
  updateSessionWorkingMemory(
    updater: (wm: SessionWorkingMemory) => SessionWorkingMemory,
  ): SessionWorkingMemory;
  /** Result HUD panels for this chat (persisted with pinned conversations). */
  sessionResultPanels(): ResultPanel[];
  pushSessionResultPanel(panel: ResultPanel): void;
  setSessionResultPanels(panels: ResultPanel[]): void;
  clearSessionResultPanels(): void;
  /**
   * Sticky `specs/proposals/YYYY-MM-DD-slug` folder for this chat so
   * "save the proposal" reuses one directory across updates.
   */
  activeProposalFolder(): { folder: string; slug: string } | undefined;
  setActiveProposalFolder(folder: string, slug: string): void;
  clearActiveProposalFolder(): void;
  appendAudit(partial: {
    actor: AuditEntry['actor'];
    category: AuditEntry['category'];
    summary: string;
    sessionId?: string;
    data?: unknown;
    redacted?: boolean;
    timestamp?: string;
  }): AuditEntry;
  recentAudit(limit?: number): AuditEntry[];
}

export function createCoreStore(): CoreStore {
  const state: {
    project: Project | undefined;
    session: Session | undefined;
    brain: BrainRuntime | undefined;
    memory: MemoryRuntime | undefined;
    playbook: PlaybookDigest | undefined;
    lastVoiceLanguage: 'es' | 'en' | undefined;
    tts: TtsRuntime | undefined;
    jobs: JobRuntime | undefined;
    stats: StatsRuntime | undefined;
    autonomy: AutonomyRuntime | undefined;
    mailTriage: MailTriageSession | undefined;
    services: ServiceManager;
    pendingBrainPath: string | undefined;
    audit: AuditEntry[];
    history: ChatMessage[];
    attachments: Map<string, StoredAttachment>;
    attachmentBrief: string | undefined;
    sessionWm: SessionWorkingMemory | undefined;
    resultPanels: ResultPanel[];
    activeProposal: { folder: string; slug: string } | undefined;
    eventListeners: Set<(event: JarvisEvent) => void>;
  } = {
    project: undefined,
    session: undefined,
    brain: undefined,
    memory: undefined,
    playbook: undefined,
    lastVoiceLanguage: undefined,
    tts: undefined,
    jobs: undefined,
    stats: undefined,
    autonomy: undefined,
    mailTriage: undefined,
    services: new ServiceManager(),
    pendingBrainPath: undefined,
    audit: [],
    history: [],
    attachments: new Map(),
    attachmentBrief: undefined,
    sessionWm: undefined,
    resultPanels: [],
    activeProposal: undefined,
    eventListeners: new Set(),
  };

  function trimHistory(): void {
    if (state.history.length > MAX_HISTORY_TURNS * 2) {
      state.history.splice(0, state.history.length - MAX_HISTORY_TURNS * 2);
    }
    let chars = state.history.reduce((sum, m) => sum + m.content.length, 0);
    while (chars > MAX_HISTORY_CHARS && state.history.length > 2) {
      const dropped = state.history.splice(0, 2);
      chars -= dropped.reduce((sum, m) => sum + m.content.length, 0);
    }
  }

  return {
    get project() {
      return state.project;
    },
    get session() {
      return state.session;
    },
    get brain() {
      return state.brain;
    },
    get memory() {
      return state.memory;
    },
    get playbook() {
      return state.playbook;
    },
    get lastVoiceLanguage() {
      return state.lastVoiceLanguage;
    },
    get tts() {
      return state.tts;
    },
    get jobs() {
      return state.jobs;
    },
    get stats() {
      return state.stats;
    },
    get autonomy() {
      return state.autonomy;
    },
    get mailTriage() {
      return state.mailTriage;
    },
    get services() {
      return state.services;
    },
    get pendingBrainPath() {
      return state.pendingBrainPath;
    },
    get audit() {
      return state.audit;
    },
    setProject(project, session) {
      closeBrain(state.brain);
      state.brain = undefined;
      state.pendingBrainPath = undefined;
      state.playbook = undefined;
      state.jobs?.clear();
      state.stats?.clearProject();
      state.autonomy?.clearProject();
      state.mailTriage = undefined;
      state.memory?.closeProject();
      state.services.shutdownAll();
      state.project = project;
      state.session = session;
      state.history = [];
      state.attachments.clear();
      state.attachmentBrief = undefined;
      state.sessionWm = undefined;
      state.resultPanels = [];
      state.activeProposal = undefined;
    },
    clearProject() {
      closeBrain(state.brain);
      state.brain = undefined;
      state.pendingBrainPath = undefined;
      state.playbook = undefined;
      state.jobs?.clear();
      state.stats?.clearProject();
      state.autonomy?.clearProject();
      state.mailTriage = undefined;
      state.memory?.closeProject();
      state.services.shutdownAll();
      state.project = undefined;
      // Keep a lobby session so chat/voice can continue without a mount.
      state.session = SessionSchema.parse({
        id: randomUUID(),
        projectId: LOBBY_PROJECT_ID,
        startedAt: new Date().toISOString(),
        status: 'active',
      });
      state.history = [];
      state.attachments.clear();
      state.attachmentBrief = undefined;
      state.sessionWm = undefined;
      state.resultPanels = [];
      state.activeProposal = undefined;
    },
    ensureSession() {
      if (state.session) return state.session;
      state.session = SessionSchema.parse({
        id: randomUUID(),
        projectId: state.project?.id ?? LOBBY_PROJECT_ID,
        startedAt: new Date().toISOString(),
        status: 'active',
      });
      return state.session;
    },
    setBrain(runtime) {
      if (state.brain && state.brain.store !== runtime.store) {
        closeBrain(state.brain);
      }
      state.brain = runtime;
      state.pendingBrainPath = undefined;
      if (state.project) {
        state.project = { ...state.project, brainPath: runtime.brainPath };
      }
    },
    clearBrain() {
      closeBrain(state.brain);
      state.brain = undefined;
      state.pendingBrainPath = undefined;
      if (state.project?.brainPath !== undefined) {
        state.project = {
          id: state.project.id,
          displayName: state.project.displayName,
          rootPath: state.project.rootPath,
          selectedAt: state.project.selectedAt,
        };
      }
    },
    setMemory(runtime) {
      if (state.memory && state.memory !== runtime) {
        state.memory.shutdown();
      }
      state.memory = runtime;
    },
    setPlaybook(digest) {
      state.playbook = digest;
    },
    setLastVoiceLanguage(language) {
      state.lastVoiceLanguage = language;
    },
    setTts(tts) {
      state.tts = tts;
    },
    setJobs(jobs) {
      state.jobs = jobs;
    },
    setStats(stats) {
      if (state.stats && state.stats !== stats) {
        state.stats.shutdown();
      }
      state.stats = stats;
    },
    setAutonomy(autonomy) {
      if (state.autonomy && state.autonomy !== autonomy) {
        state.autonomy.shutdown();
      }
      state.autonomy = autonomy;
    },
    setMailTriage(session) {
      state.mailTriage = session;
    },
    setPendingBrainPath(path) {
      state.pendingBrainPath = path;
    },
    subscribeEvents(listener) {
      state.eventListeners.add(listener);
      return () => {
        state.eventListeners.delete(listener);
      };
    },
    emitEvent(event) {
      for (const listener of state.eventListeners) {
        try {
          listener(event);
        } catch {
          // listeners must not break emitters
        }
      }
    },
    chatHistory() {
      return [...state.history];
    },
    appendChatTurn(userMessage, assistantText, attachments) {
      if (assistantText.trim() === '') return;
      state.history.push({
        role: 'user',
        content: userMessage,
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
      });
      state.history.push({ role: 'assistant', content: assistantText });
      trimHistory();
    },
    rememberAttachments(items) {
      for (const item of items) state.attachments.set(item.ref.id, item);
    },
    getAttachment(id) {
      return state.attachments.get(id);
    },
    listAttachments() {
      return [...state.attachments.values()];
    },
    loadAttachments(items) {
      for (const item of items) state.attachments.set(item.ref.id, item);
    },
    appendUserMessage(userMessage) {
      const trimmed = userMessage.trim();
      if (trimmed === '') return;
      state.history.push({ role: 'user', content: trimmed });
      trimHistory();
    },
    dropTrailingUnansweredUser() {
      const last = state.history.at(-1);
      if (last?.role === 'user') state.history.pop();
    },
    appendAssistantNotice(text) {
      const trimmed = text.trim();
      if (trimmed === '') return;
      state.history.push({ role: 'assistant', content: trimmed });
      trimHistory();
    },
    replaceChatHistory(messages) {
      const next: ChatMessage[] = [];
      for (const m of messages) {
        if (m.role !== 'user' && m.role !== 'assistant') continue;
        const content = m.content.trim();
        if (content === '') continue;
        next.push({
          role: m.role,
          content,
          ...(m.attachments && m.attachments.length > 0 ? { attachments: m.attachments } : {}),
        });
      }
      state.history = next.slice(-40);
    },
    rememberAttachmentBrief(text) {
      const trimmed = text.trim();
      if (trimmed === '') return;
      state.attachmentBrief = trimmed;
    },
    attachmentBrief() {
      return state.attachmentBrief;
    },
    clearChatHistory() {
      state.history = [];
      state.attachments.clear();
      state.attachmentBrief = undefined;
      state.sessionWm = undefined;
      state.resultPanels = [];
      state.activeProposal = undefined;
    },
    sessionWorkingMemory() {
      return state.sessionWm ? cloneSessionWorkingMemory(state.sessionWm) : undefined;
    },
    setSessionWorkingMemory(wm) {
      state.sessionWm = wm ? cloneSessionWorkingMemory(wm) : undefined;
    },
    ensureSessionWorkingMemory() {
      if (!state.session) {
        state.session = SessionSchema.parse({
          id: randomUUID(),
          projectId: state.project?.id ?? LOBBY_PROJECT_ID,
          startedAt: new Date().toISOString(),
          status: 'active',
        });
      }
      const sessionId = state.session.id;
      if (!state.sessionWm || state.sessionWm.sessionId !== sessionId) {
        state.sessionWm = emptySessionWorkingMemory(sessionId);
      }
      return cloneSessionWorkingMemory(state.sessionWm);
    },
    updateSessionWorkingMemory(updater) {
      if (!state.session) {
        state.session = SessionSchema.parse({
          id: randomUUID(),
          projectId: state.project?.id ?? LOBBY_PROJECT_ID,
          startedAt: new Date().toISOString(),
          status: 'active',
        });
      }
      const sessionId = state.session.id;
      const base =
        state.sessionWm && state.sessionWm.sessionId === sessionId
          ? cloneSessionWorkingMemory(state.sessionWm)
          : emptySessionWorkingMemory(sessionId);
      const next = updater(base);
      state.sessionWm = cloneSessionWorkingMemory(next);
      return cloneSessionWorkingMemory(state.sessionWm);
    },
    sessionResultPanels() {
      return state.resultPanels.map((p) => structuredClone(p));
    },
    pushSessionResultPanel(panel) {
      state.resultPanels = [...state.resultPanels, structuredClone(panel)].slice(
        -MAX_RESULT_PANELS,
      );
    },
    setSessionResultPanels(panels) {
      state.resultPanels = panels.slice(0, MAX_RESULT_PANELS).map((p) => structuredClone(p));
    },
    clearSessionResultPanels() {
      state.resultPanels = [];
    },
    activeProposalFolder() {
      return state.activeProposal
        ? { folder: state.activeProposal.folder, slug: state.activeProposal.slug }
        : undefined;
    },
    setActiveProposalFolder(folder, slug) {
      state.activeProposal = { folder, slug };
    },
    clearActiveProposalFolder() {
      state.activeProposal = undefined;
    },
    appendAudit(partial) {
      const entry = AuditEntrySchema.parse({
        id: randomUUID(),
        timestamp: partial.timestamp ?? new Date().toISOString(),
        actor: partial.actor,
        category: partial.category,
        summary: partial.summary,
        ...(partial.sessionId !== undefined ? { sessionId: partial.sessionId } : {}),
        ...(partial.data !== undefined ? { data: partial.data } : {}),
        redacted: partial.redacted ?? false,
      });
      state.audit.push(entry);
      if (state.audit.length > MAX_AUDIT_ENTRIES) {
        state.audit.splice(0, state.audit.length - MAX_AUDIT_ENTRIES);
      }
      return entry;
    },
    recentAudit(limit = 100) {
      return state.audit.slice(-limit);
    },
  };
}
