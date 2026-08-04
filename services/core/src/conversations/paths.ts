import path from 'node:path';
import { jarvisDataDir, indexKeyForProject } from '@jarvis/brain-index';
import { LOBBY_PROJECT_ID } from '../project/lobby.js';
import type { Project } from '@jarvis/contracts';

export function conversationsDir(): string {
  return path.join(jarvisDataDir(), 'conversations');
}

export function conversationKeyForProject(project: Project | undefined): string {
  if (!project || project.id === LOBBY_PROJECT_ID) return 'lobby';
  return indexKeyForProject(project.rootPath);
}

export function conversationsPathForKey(projectKey: string): string {
  return path.join(conversationsDir(), `${projectKey}.json`);
}
