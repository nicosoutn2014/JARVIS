import { randomUUID } from 'node:crypto';
import os from 'node:os';
import type { Project, Session } from '@jarvis/contracts';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';

/** Stable UUID for the lobby (no mounted project). */
export const LOBBY_PROJECT_ID = '00000000-0000-4000-8000-0000000000b1';

/** Synthetic workspace used when no real project is mounted (lobby / voice). */
export function lobbyProject(): Project {
  return ProjectSchema.parse({
    id: LOBBY_PROJECT_ID,
    displayName: 'No project',
    rootPath: os.homedir(),
    selectedAt: new Date().toISOString(),
  });
}

export function ensureLobbySession(session: Session | undefined): Session {
  if (session) return session;
  return SessionSchema.parse({
    id: randomUUID(),
    projectId: LOBBY_PROJECT_ID,
    startedAt: new Date().toISOString(),
    status: 'active',
  });
}

export const LOBBY_TOOLS = ['find_project', 'select_project', 'read_attachment'] as const;

export function isLobbyProject(project: Project | undefined): boolean {
  return project === undefined || project.id === LOBBY_PROJECT_ID;
}
