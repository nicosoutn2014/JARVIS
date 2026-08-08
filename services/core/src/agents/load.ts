import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AgentPrompt {
  id: string;
  version: number;
  updated: string;
  body: string;
}

/**
 * Walk up from this module to the repo root (the directory holding
 * pnpm-workspace.yaml) and return its `agents/` directory. Resolving from the
 * module rather than process.cwd() keeps prompt loading independent of where
 * the core was started from.
 */
function findAgentsDir(): string {
  const override = process.env['JARVIS_AGENTS_DIR'];
  if (override !== undefined && override !== '') return override;

  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 10; i++) {
    try {
      readFileSync(path.join(dir, 'pnpm-workspace.yaml'), 'utf8');
      return path.join(dir, 'agents');
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  throw new Error(
    'Could not locate the agents/ directory. Set JARVIS_AGENTS_DIR to its absolute path.',
  );
}

function parseFrontmatter(raw: string, file: string): AgentPrompt {
  // Tolerate a BOM / leading blank lines (editors sometimes insert them).
  const trimmed = raw.replace(/^\uFEFF/, '').replace(/^\s+/, '');
  if (!trimmed.startsWith('---')) {
    throw new Error(`${file}: missing frontmatter`);
  }
  raw = trimmed;
  const end = raw.indexOf('\n---', 3);
  if (end === -1) throw new Error(`${file}: unterminated frontmatter`);
  const header = raw.slice(3, end);
  const body = raw.slice(raw.indexOf('\n', end + 1) + 1).trim();
  if (body === '') throw new Error(`${file}: empty prompt body`);

  const fields = new Map<string, string>();
  for (const line of header.split('\n')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    fields.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }

  const id = fields.get('id');
  const versionRaw = fields.get('version');
  const version = Number(versionRaw);
  if (id === undefined || id === '') throw new Error(`${file}: missing id`);
  if (!Number.isInteger(version) || version < 1) {
    throw new Error(`${file}: version must be a positive integer, got ${String(versionRaw)}`);
  }

  return { id, version, updated: fields.get('updated') ?? 'unknown', body };
}

const cache = new Map<string, AgentPrompt>();
let specialistContractCache: AgentPrompt | undefined;

/** @internal — tests that swap JARVIS_AGENTS_DIR must clear between cases. */
export function clearAgentPromptCache(): void {
  cache.clear();
  specialistContractCache = undefined;
}

/**
 * Optional thin orientation file (infra + Mongo/TZ dig-in rules).
 * Appended for Jarvis and Stats — both dig into ClickNChef Mongo.
 * Missing file is fine — discovery tools + brain remain the source of truth.
 */
function appendDomainOrientation(agentsDir: string, id: string, body: string): string {
  if (id !== 'jarvis' && id !== 'stats') return body;
  // Shared ClickNChef orientation lives next to Jarvis; Stats reuses it.
  const domainFile = path.join(agentsDir, 'jarvis', 'domain-clicknchef.md');
  try {
    const domain = readFileSync(domainFile, 'utf8').trim();
    if (domain === '') return body;
    return `${body}\n\n---\n\n${domain}`;
  } catch {
    return body;
  }
}

/**
 * Load an agent's system prompt from `agents/<id>/system.md`.
 * Throws rather than falling back: an agent without its prompt is an agent
 * without its rules.
 */
export function loadAgentPrompt(id: string): AgentPrompt {
  const cached = cache.get(id);
  if (cached) return cached;

  const agentsDir = findAgentsDir();
  const file = path.join(agentsDir, id, 'system.md');
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    throw new Error(`Missing agent prompt: ${file}`);
  }
  const prompt = parseFrontmatter(raw, file);
  if (prompt.id !== id) {
    throw new Error(`${file}: frontmatter id "${prompt.id}" does not match directory "${id}"`);
  }
  const withDomain = {
    ...prompt,
    body: appendDomainOrientation(agentsDir, id, prompt.body),
  };
  cache.set(id, withDomain);
  return withDomain;
}

/**
 * Shared contract for every specialist (result JSON, no fake Done, etc.).
 * Loaded from `agents/SPECIALIST.md`.
 */
export function loadSpecialistContract(): AgentPrompt {
  if (specialistContractCache) return specialistContractCache;
  const file = path.join(findAgentsDir(), 'SPECIALIST.md');
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    throw new Error(`Missing specialist contract: ${file}`);
  }
  const prompt = parseFrontmatter(raw, file);
  specialistContractCache = prompt;
  return prompt;
}

/** Agents whose work is checked against the filesystem / mutations. */
export const WRITER_AGENT_IDS = new Set(['spec', 'coding', 'documentation']);

export function isWriterAgent(agentId: string): boolean {
  return WRITER_AGENT_IDS.has(agentId);
}
