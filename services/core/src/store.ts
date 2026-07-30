import { randomUUID } from 'node:crypto';
import type { AuditEntry, Project, Session } from '@jarvis/contracts';
import { AuditEntrySchema } from '@jarvis/contracts';

const MAX_AUDIT_ENTRIES = 500;

export interface CoreStore {
  project: Project | undefined;
  session: Session | undefined;
  audit: AuditEntry[];
  setProject(project: Project, session: Session): void;
  clearProject(): void;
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
  const state: { project: Project | undefined; session: Session | undefined; audit: AuditEntry[] } =
    {
      project: undefined,
      session: undefined,
      audit: [],
    };

  return {
    get project() {
      return state.project;
    },
    get session() {
      return state.session;
    },
    get audit() {
      return state.audit;
    },
    setProject(project, session) {
      state.project = project;
      state.session = session;
    },
    clearProject() {
      state.project = undefined;
      state.session = undefined;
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
