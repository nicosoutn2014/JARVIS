import type { BrainIndexStats, Project } from '@jarvis/contracts';
import { indexBrain, type BrainStore, type IndexBrainOptions } from '@jarvis/brain-index';

export interface BrainRuntime {
  store: BrainStore;
  stats: BrainIndexStats;
  brainPath: string;
  /** What the last index pass actually did, so callers can report it. */
  lastPass: { updatedNotes: number; skippedNotes: number };
}

export async function openAndIndexBrain(
  project: Project,
  brainPath: string,
  options: { force?: boolean; signal?: AbortSignal; reuse?: BrainStore } = {},
): Promise<BrainRuntime> {
  const indexOptions: IndexBrainOptions = {
    projectRoot: project.rootPath,
    brainPath,
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
    ...(options.force !== undefined ? { force: options.force } : {}),
    ...(options.reuse !== undefined ? { store: options.reuse } : {}),
  };
  const result = await indexBrain(indexOptions);
  return {
    store: result.store,
    stats: result.stats,
    brainPath,
    lastPass: { updatedNotes: result.updatedNotes, skippedNotes: result.skippedNotes },
  };
}

export function closeBrain(runtime: BrainRuntime | undefined): void {
  if (!runtime) return;
  try {
    runtime.store.close();
  } catch {
    // already closed
  }
}
