import path from 'node:path';
import { jarvisDataDir, indexKeyForProject } from '@jarvis/brain-index';

export function statsDir(): string {
  return path.join(jarvisDataDir(), 'stats');
}

export function statsPathForProject(projectRoot: string): string {
  return path.join(statsDir(), `${indexKeyForProject(projectRoot)}.sqlite`);
}

export function secretsPathForProject(projectRoot: string): string {
  return path.join(jarvisDataDir(), 'secrets', `${indexKeyForProject(projectRoot)}.env`);
}

export function secretsExamplePath(): string {
  return path.join(jarvisDataDir(), 'secrets', 'EXAMPLE.env');
}
