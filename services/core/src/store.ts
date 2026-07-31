import { randomUUID } from 'node:crypto';
import type { AuditEntry, ChatMessage, Project, Session } from '@jarvis/contracts';
import { AuditEntrySchema } from '@jarvis/contracts';
import type { BrainRuntime } from './brain/runtime.js';
import { closeBrain } from './brain/runtime.js';
import type { MemoryRuntime } from './memory/runtime.js';
import { ServiceManager } from './dev/services.js';

const MAX_AUDIT_ENTRIES = 500;

/**
 * Working-memory bounds (master plan §8). History has to fit inside the
 * model's context window alongside the system prompt, retrieved content and
 * the reply, so it is capped by turns and by characters — oldest first.
 */
const MAX_HISTORY_TURNS = 12;
const MAX_HISTORY_CHARS = 6_000;

export interface CoreStore {
  project: Project | undefined;
  session: Session | undefined;
  brain: BrainRuntime | undefined;
  /** Persistent memory (project + global). Working memory is chatHistory(). */
  memory: MemoryRuntime | undefined;
  /** Session-scoped long-running processes (not long-term memory). */
  services: ServiceManager;
  /** Set while auto-mount index runs; cleared when ready or failed. */
  pendingBrainPath: string | undefined;
  audit: AuditEntry[];
  setProject(project: Project, session: Session): void;
  clearProject(): void;
  setBrain(runtime: BrainRuntime): void;
  clearBrain(): void;
  setMemory(runtime: MemoryRuntime): void;
  setPendingBrainPath(path: string | undefined): void;
  /**
   * Conversation turns for the active session. Only user and assistant text is
   * kept — tool calls and their results are evidence for one turn, not working
   * memory, and re-feeding a stale file listing would waste the context window.
   */
  chatHistory(): ChatMessage[];
  appendChatTurn(userMessage: string, assistantText: string): void;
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
    services: ServiceManager;
    pendingBrainPath: string | undefined;
    audit: AuditEntry[];
    history: ChatMessage[];
  } = {
    project: undefined,
    session: undefined,
    brain: undefined,
    memory: undefined,
    services: new ServiceManager(),
    pendingBrainPath: undefined,
    audit: [],
    history: [],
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
      state.memory?.closeProject();
      state.services.shutdownAll();
      state.project = undefined;
      state.session = undefined;
      state.history = [];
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
    setPendingBrainPath(path) {
      state.pendingBrainPath = path;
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
