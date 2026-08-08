import {
  MemoryStore,
  projectMemoryScope,
  sessionMemoryScope,
  type SaveMemoryInput,
} from '@jarvis/memory';
import type { MemoryRecord, MemorySensitivity } from '@jarvis/contracts';

/**
 * Open memory DBs for the active project. Global is always available;
 * project store opens with the selected root (outside the project tree).
 */
export interface MemoryRuntime {
  global: MemoryStore;
  project: MemoryStore | undefined;
  projectRoot: string | undefined;
  ensureProject(projectRoot: string): Promise<void>;
  closeProject(): void;
  shutdown(): void;
  saveForProject(
    projectRoot: string,
    input: Omit<SaveMemoryInput, 'scope'> & { scope?: string },
  ): Promise<MemoryRecord>;
  searchProject(
    projectRoot: string,
    query: string,
    options?: { limit?: number; includeGlobal?: boolean },
  ): Promise<MemoryRecord[]>;
  /** Newest episodic notes for light cross-session recall (Jarvis inject). */
  listRecentEpisodic(projectRoot: string, limit?: number): Promise<MemoryRecord[]>;
}

export async function createMemoryRuntime(): Promise<MemoryRuntime> {
  const global = await MemoryStore.openGlobal();
  let project: MemoryStore | undefined;
  let projectRoot: string | undefined;

  const runtime: MemoryRuntime = {
    get global() {
      return global;
    },
    get project() {
      return project;
    },
    get projectRoot() {
      return projectRoot;
    },
    async ensureProject(root) {
      if (projectRoot === root && project) return;
      project?.close();
      project = await MemoryStore.openProject(root);
      projectRoot = root;
    },
    closeProject() {
      project?.close();
      project = undefined;
      projectRoot = undefined;
    },
    shutdown() {
      runtime.closeProject();
      global.close();
    },
    async saveForProject(root, input) {
      await runtime.ensureProject(root);
      const store = input.kind === 'global' ? global : project!;
      const scope =
        input.scope ??
        (input.kind === 'global'
          ? 'global'
          : input.kind === 'episodic' && input.sessionId
            ? sessionMemoryScope(input.sessionId)
            : projectMemoryScope(root));
      return store.save({ ...input, scope });
    },
    async searchProject(root, query, options = {}) {
      await runtime.ensureProject(root);
      const scope = projectMemoryScope(root);
      const limit = options.limit ?? 12;
      const pinned = project!.list({
        scopes: [scope],
        status: ['pinned'],
        limit: 5,
      });
      const local = project!.search({
        query,
        scopes: [scope],
        includeGlobal: false,
        limit,
      });
      const seen = new Set<string>();
      const merged: MemoryRecord[] = [];
      for (const m of pinned) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        merged.push(m);
      }
      for (const m of local) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        merged.push(m);
      }
      if (options.includeGlobal === false) return merged.slice(0, limit);
      const gPinned = global.list({ scopes: ['global'], status: ['pinned'], limit: 3 });
      const g = global.search({
        query,
        scopes: ['global'],
        limit: 4,
      });
      for (const m of [...gPinned, ...g]) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        merged.push(m);
      }
      return merged.slice(0, limit);
    },
    async listRecentEpisodic(root, limit = 4) {
      await runtime.ensureProject(root);
      const scope = projectMemoryScope(root);
      return project!
        .list({ scopes: [scope], status: ['active', 'pinned'], limit: Math.max(limit * 3, 12) })
        .filter((m) => m.kind === 'episodic')
        .slice(0, limit);
    },
  };
  return runtime;
}

export function requiredLevelForMemory(sensitivity: MemorySensitivity, confidence: number): 1 | 2 {
  if (sensitivity === 'high_impact' || sensitivity === 'sensitive') return 2;
  if (confidence < 0.5) return 2;
  return 1;
}
