import { randomUUID } from 'node:crypto';
import type { AuditEntry, ChatMessage, JarvisEvent, Project, Session } from '@jarvis/contracts';
import { AuditEntrySchema, SessionSchema } from '@jarvis/contracts';
import type { BrainRuntime } from './brain/runtime.js';
import { closeBrain } from './brain/runtime.js';
import type { JobRuntime } from './jobs/runtime.js';
import type { MemoryRuntime } from './memory/runtime.js';
import { ServiceManager } from './dev/services.js';
import { LOBBY_PROJECT_ID } from './project/lobby.js';
import type { PlaybookDigest } from './project/playbook.js';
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
   * kept — tool calls and their results are evidence for one turn, not working
   * memory, and re-feeding a stale file listing would waste the context window.
   */
  chatHistory(): ChatMessage[];
  appendChatTurn(userMessage: string, assistantText: string): void;
  /** Assistant-only notice (async job completion) — no synthetic user turn. */
  appendAssistantNotice(text: string): void;
  /**
   * Replace working memory (e.g. resume a pinned conversation). Keeps only
   * user/assistant text; caps at 40 messages so a saved thread can be fuller
   * than the usual trim until the next append.
   */
  replaceChatHistory(messages: ChatMessage[]): void;
  clearChatHistory(): void;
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
    appendChatTurn(userMessage, assistantText) {
      if (assistantText.trim() === '') return;
      state.history.push({ role: 'user', content: userMessage });
      state.history.push({ role: 'assistant', content: assistantText });
      trimHistory();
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
        next.push({ role: m.role, content });
      }
      state.history = next.slice(-40);
    },
    clearChatHistory() {
      state.history = [];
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
