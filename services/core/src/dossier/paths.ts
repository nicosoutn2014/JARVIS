import path from 'node:path';
import { jarvisDataDir, indexKeyForProject } from '@jarvis/brain-index';

export function dossierDir(): string {
  return path.join(jarvisDataDir(), 'dossier');
}

export function dossierPathForProject(projectRoot: string): string {
  return path.join(dossierDir(), `${indexKeyForProject(projectRoot)}.json`);
}
