import type { Project } from '@jarvis/contracts';
import { BrainStore, discoverBrainCandidates, pickAutoMountBrain } from '@jarvis/brain-index';
import type { CoreStore } from '../store.js';
import { openAndIndexBrain } from './runtime.js';

export type AutoMountState =
  | { status: 'none' }
  | { status: 'indexing'; brainPath: string }
  | { status: 'ready'; brainPath: string }
  | { status: 'ambiguous'; candidates: string[] }
  | { status: 'failed'; brainPath: string; error: string };

/**
 * Opening a project mounts its brain by itself: the user picked the project,
 * and being asked a second question about a `brain/` folder that is plainly
 * there is friction. A project with no brain proceeds silently — absence is
 * normal, not an error.
 *
 * Indexing runs detached because a large vault takes real time and project
 * selection must stay instant. Progress is observable via `GET /v1/brain`.
 */
export function startBrainAutoMount(
  store: CoreStore,
  project: Project,
  onSettled?: (state: AutoMountState) => void,
): Promise<AutoMountState> {
  return (async (): Promise<AutoMountState> => {
    let candidates;
    try {
      candidates = await discoverBrainCandidates(project.rootPath);
    } catch {
      return { status: 'none' };
    }

    const picked = pickAutoMountBrain(candidates);
    if (!picked) {
      // Several equally plausible roots: mounting the wrong tree is worse than
      // asking, so surface them instead of guessing.
      const confident = candidates.filter((c) => c.reason !== 'markdown_dense');
      return confident.length > 1
        ? { status: 'ambiguous', candidates: confident.map((c) => c.path) }
        : { status: 'none' };
    }

    // Index detached: never make project selection wait on a vault walk.
    // If a previous index already has notes, surface it immediately so the
    // 3D graph can build up while the background pass refreshes.
    store.setPendingBrainPath(picked.path);
    void (async () => {
      let reuse: BrainStore | undefined;
      try {
        reuse = await BrainStore.open(project.rootPath);
        const warmStats = reuse.stats(picked.path);
        if (store.project?.id === project.id && warmStats.noteCount > 0) {
          store.setBrain({
            store: reuse,
            stats: warmStats,
            brainPath: picked.path,
            lastPass: { updatedNotes: 0, skippedNotes: warmStats.noteCount },
          });
          // Keep pending so the UI can still show "indexing" while refreshing.
          store.setPendingBrainPath(picked.path);
        }

        const runtime = await openAndIndexBrain(project, picked.path, {
          ...(reuse !== undefined ? { reuse } : {}),
        });
        // The user may have switched projects while this ran.
        if (store.project?.id !== project.id) {
          runtime.store.close();
          return;
        }
        store.setBrain(runtime);
        const audit = store.appendAudit({
          ...(store.session ? { sessionId: store.session.id } : {}),
          actor: 'system',
          category: 'project',
          summary: `Brain auto-mounted at ${picked.path}`,
          data: { ...runtime.stats, ...runtime.lastPass, reason: picked.reason },
        });
        void audit;
        onSettled?.({ status: 'ready', brainPath: picked.path });
      } catch (err: unknown) {
        const error = err instanceof Error ? err.message : 'index_failed';
        if (store.project?.id === project.id) {
          store.setPendingBrainPath(undefined);
          store.appendAudit({
            ...(store.session ? { sessionId: store.session.id } : {}),
            actor: 'system',
            category: 'project',
            summary: `Brain auto-mount failed at ${picked.path}`,
            data: { error },
          });
        }
        // A failed index must not break the session; Jarvis keeps working
        // without the brain.
        onSettled?.({ status: 'failed', brainPath: picked.path, error });
      }
    })();

    return { status: 'indexing', brainPath: picked.path };
  })();
}
