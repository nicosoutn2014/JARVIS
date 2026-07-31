import { createHash } from 'node:crypto';
import path from 'node:path';
import { jarvisDataDir, indexKeyForProject } from '@jarvis/brain-index';

/**
 * Memory SQLite files live under Jarvis's data directory — never inside the
 * project. Same precedent as the brain index (HANDOFF Prompt 9).
 */

export function memoryDir(): string {
  return path.join(jarvisDataDir(), 'memory');
}

/** Per-project DB (project + episodic rows scoped to that project). */
export function memoryPathForProject(projectRoot: string): string {
  return path.join(memoryDir(), `${indexKeyForProject(projectRoot)}.sqlite`);
}

/** Cross-project global memories. */
export function globalMemoryPath(): string {
  return path.join(memoryDir(), 'global.sqlite');
}

/** Stable scope string for a project — derived from the canonical root only. */
export function projectMemoryScope(projectRoot: string): string {
  return `project:${indexKeyForProject(projectRoot)}`;
}

export function sessionMemoryScope(sessionId: string): string {
  return `session:${sessionId}`;
}

export function contentHash(content: string): string {
  return createHash('sha256').update(content.trim().toLowerCase()).digest('hex').slice(0, 16);
}

export { jarvisDataDir, indexKeyForProject };
