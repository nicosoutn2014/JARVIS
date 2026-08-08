import type { CoreStore } from '../store.js';
import { LOBBY_PROJECT_ID } from '../project/lobby.js';
import {
  buildEpisodicFlushText,
  emptySessionWorkingMemory,
  sessionWmHasWork,
} from './memory.js';

/**
 * Persist a light episodic note from the current session WM + chat turns,
 * then return whether anything was written. Caller clears WM/history after.
 */
export async function flushSessionEpisodicToMemory(store: CoreStore): Promise<boolean> {
  const project = store.project;
  const memory = store.memory;
  const session = store.session;
  if (!project || !memory || !session) return false;
  if (project.id === LOBBY_PROJECT_ID) return false;

  const wm = store.sessionWorkingMemory() ?? emptySessionWorkingMemory(session.id);
  if (!sessionWmHasWork(wm) && store.chatHistory().length < 4) return false;

  const content = buildEpisodicFlushText({
    wm,
    history: store.chatHistory(),
  });
  if (!content) return false;

  try {
    await memory.saveForProject(project.rootPath, {
      content,
      kind: 'episodic',
      source: 'session_wm_flush',
      confidence: 0.7,
      sensitivity: 'normal',
      status: 'active',
      sessionId: session.id,
      projectId: project.id,
    });
    return true;
  } catch {
    return false;
  }
}
