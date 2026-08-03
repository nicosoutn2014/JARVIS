import { readFile } from 'node:fs/promises';
import { secretsPathForProject } from './paths.js';

/**
 * Load KEY=VALUE lines from `{jarvisDataDir}/secrets/{projectKey}.env`.
 * Never log values. Missing file → empty map.
 */
export async function loadProjectSecrets(projectRoot: string): Promise<Record<string, string>> {
  const file = secretsPathForProject(projectRoot);
  try {
    const raw = await readFile(file, 'utf8');
    return parseEnvFile(raw);
  } catch {
    return {};
  }
}

export function parseEnvFile(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key !== '') out[key] = value;
  }
  return out;
}

export function secretPresent(secrets: Record<string, string>, key: string): boolean {
  const v = secrets[key];
  return typeof v === 'string' && v.trim() !== '';
}
