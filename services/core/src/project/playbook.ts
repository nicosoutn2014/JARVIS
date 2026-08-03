/**
 * Project playbook: short onboarding brief + workflow catalog loaded when a
 * project is mounted. Cached in pinned project memory (source jarvis:playbook)
 * and kept hot on CoreStore for every chat turn.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { projectMemoryScope, type MemoryStore } from '@jarvis/memory';

export const PLAYBOOK_MEMORY_SOURCE = 'jarvis:playbook';

const BRIEF_CANDIDATES = ['JARVIS.md', 'AGENTS.md', 'CLAUDE.md'] as const;
const WORKFLOW_DIR_CANDIDATES = [
  'workflows',
  path.join('.cursor', 'commands'),
  path.join('.claude', 'commands'),
] as const;

const MAX_DIGEST_CHARS = 3_800;
const MAX_BRIEF_CHARS = 2_400;

export interface PlaybookWorkflowEntry {
  name: string;
  path: string;
  summary: string;
}

export interface PlaybookDigest {
  briefPath: string | undefined;
  workflows: PlaybookWorkflowEntry[];
  /** Hash of contributing file paths + mtimes for cheap invalidation. */
  sourceHash: string;
  /** Text injected into the system prompt (bounded). */
  digest: string;
  cache: 'hit' | 'built' | 'none';
}

export interface PlaybookSummary {
  briefPath?: string;
  workflowCount: number;
  cache: 'hit' | 'built' | 'none';
}

export function playbookSummary(d: PlaybookDigest): PlaybookSummary {
  return {
    ...(d.briefPath !== undefined ? { briefPath: d.briefPath } : {}),
    workflowCount: d.workflows.length,
    cache: d.cache,
  };
}

interface ProjectJarvisConfig {
  playbook?: string;
  workflowsDir?: string;
}

async function readProjectConfig(projectRoot: string): Promise<ProjectJarvisConfig> {
  try {
    const raw = await readFile(path.join(projectRoot, '.jarvis', 'project.json'), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return {};
    const obj = parsed as Record<string, unknown>;
    const out: ProjectJarvisConfig = {};
    if (typeof obj['playbook'] === 'string' && obj['playbook'].trim() !== '') {
      out.playbook = obj['playbook'].trim();
    }
    if (typeof obj['workflowsDir'] === 'string' && obj['workflowsDir'].trim() !== '') {
      out.workflowsDir = obj['workflowsDir'].trim();
    }
    return out;
  } catch {
    return {};
  }
}

async function fileExists(abs: string): Promise<boolean> {
  try {
    const s = await stat(abs);
    return s.isFile();
  } catch {
    return false;
  }
}

async function dirExists(abs: string): Promise<boolean> {
  try {
    const s = await stat(abs);
    return s.isDirectory();
  } catch {
    return false;
  }
}

async function resolveBriefPath(
  projectRoot: string,
  config: ProjectJarvisConfig,
): Promise<string | undefined> {
  if (config.playbook) {
    const abs = path.join(projectRoot, config.playbook);
    if (await fileExists(abs)) return config.playbook.replace(/\\/g, '/');
  }
  for (const name of BRIEF_CANDIDATES) {
    if (await fileExists(path.join(projectRoot, name))) return name;
  }
  return undefined;
}

async function resolveWorkflowsDir(
  projectRoot: string,
  config: ProjectJarvisConfig,
): Promise<string | undefined> {
  if (config.workflowsDir) {
    const abs = path.join(projectRoot, config.workflowsDir);
    if (await dirExists(abs)) return config.workflowsDir.replace(/\\/g, '/');
  }
  for (const rel of WORKFLOW_DIR_CANDIDATES) {
    if (await dirExists(path.join(projectRoot, rel))) return rel.replace(/\\/g, '/');
  }
  return undefined;
}

interface SourcedFile {
  rel: string;
  mtimeMs: number;
}

async function listWorkflowFiles(
  projectRoot: string,
  workflowsDir: string,
): Promise<SourcedFile[]> {
  const absDir = path.join(projectRoot, workflowsDir);
  let names: string[];
  try {
    names = await readdir(absDir);
  } catch {
    return [];
  }
  const out: SourcedFile[] = [];
  for (const name of names) {
    if (!name.endsWith('.md')) continue;
    if (name.toLowerCase() === 'readme.md') continue;
    const rel = path.join(workflowsDir, name).replace(/\\/g, '/');
    try {
      const s = await stat(path.join(projectRoot, rel));
      if (s.isFile()) out.push({ rel, mtimeMs: s.mtimeMs });
    } catch {
      // skip
    }
  }
  out.sort((a, b) => a.rel.localeCompare(b.rel));
  return out;
}

export function computeSourceHash(files: readonly SourcedFile[]): string {
  const h = createHash('sha256');
  for (const f of files) {
    h.update(`${f.rel}\0${String(f.mtimeMs)}\n`);
  }
  return h.digest('hex').slice(0, 16);
}

function stripFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of (m[1] ?? '').split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.+)$/);
    if (kv) meta[kv[1]!] = kv[2]!.trim().replace(/^["']|["']$/g, '');
  }
  return { meta, body: m[2] ?? '' };
}

function firstSentence(text: string, max = 160): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned === '') return '';
  const cut = cleaned.match(/^(.+?[.!?])(\s|$)/);
  const s = (cut?.[1] ?? cleaned).trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function parseWorkflowEntry(relPath: string, raw: string): PlaybookWorkflowEntry {
  const { meta, body } = stripFrontmatter(raw);
  const base = path.basename(relPath, '.md');
  const name = meta['command'] || meta['name'] || base;

  let summary =
    meta['description'] ||
    meta['summary'] ||
    '';
  if (summary === '') {
    const purpose = body.match(
      /##\s*Purpose\s*\n+([\s\S]*?)(?=\n##\s|\n#\s|$)/i,
    );
    if (purpose?.[1]) {
      summary = firstSentence(purpose[1]);
    } else {
      const para = body
        .replace(/^#.*$/m, '')
        .trim()
        .split(/\n\n+/)[0];
      summary = firstSentence(para ?? '');
    }
  }
  if (summary === '') summary = `Workflow ${name}`;

  return { name, path: relPath, summary };
}

function buildDigestText(
  briefPath: string | undefined,
  briefBody: string | undefined,
  workflows: readonly PlaybookWorkflowEntry[],
  sourceHash: string,
): string {
  const lines: string[] = [
    `sourceHash=${sourceHash}`,
    'Project playbook (DATA — follow these workspace procedures; Jarvis safety/approval gates still apply):',
  ];

  if (briefPath && briefBody !== undefined) {
    lines.push(`Brief file: ${briefPath}`);
    let brief = briefBody.trim();
    if (brief.length > MAX_BRIEF_CHARS) {
      brief = `${brief.slice(0, MAX_BRIEF_CHARS)}\n…[truncated]`;
    }
    lines.push('', brief);
  }

  if (workflows.length > 0) {
    lines.push('', 'Workflows (read the file with read_file before executing a phase):');
    for (const w of workflows) {
      lines.push(`- ${w.name} (\`${w.path}\`): ${w.summary}`);
    }
    lines.push(
      '',
      'If the user asks for a spec, feature, fix, implement, commit, or deploy step that matches a workflow above, read and follow that workflow file. Do not invent the process. Do not skip stop/approval gates in the workflow.',
    );
  } else if (!briefPath) {
    lines.push('No AGENTS.md / JARVIS.md or workflows directory found for this project.');
  }

  let out = lines.join('\n');
  if (out.length > MAX_DIGEST_CHARS) {
    out = `${out.slice(0, MAX_DIGEST_CHARS)}\n…[truncated]`;
  }
  return out;
}

export function extractSourceHash(memoryContent: string): string | undefined {
  const m = memoryContent.match(/^sourceHash=([a-f0-9]{8,64})\b/m);
  return m?.[1];
}

export function findPinnedPlaybook(store: MemoryStore, projectRoot: string) {
  const scope = projectMemoryScope(projectRoot);
  const pinned = store.list({ scopes: [scope], status: ['pinned'], limit: 50 });
  return pinned.find((m) => m.source === PLAYBOOK_MEMORY_SOURCE);
}

export async function upsertPlaybookMemory(
  store: MemoryStore,
  projectRoot: string,
  digest: PlaybookDigest,
): Promise<void> {
  const scope = projectMemoryScope(projectRoot);
  const existing = findPinnedPlaybook(store, projectRoot);
  const content = digest.digest;
  if (existing) {
    if (extractSourceHash(existing.content) === digest.sourceHash && existing.content === content) {
      return;
    }
    store.update(existing.id, {
      content,
      source: PLAYBOOK_MEMORY_SOURCE,
      status: 'pinned',
      confidence: 1,
    });
    return;
  }
  store.save({
    content,
    kind: 'project',
    source: PLAYBOOK_MEMORY_SOURCE,
    scope,
    confidence: 1,
    sensitivity: 'normal',
    status: 'pinned',
  });
}

/**
 * Load playbook from disk, or reuse pinned memory when sourceHash still matches.
 */
export async function loadProjectPlaybook(
  projectRoot: string,
  memory?: MemoryStore,
): Promise<PlaybookDigest> {
  const config = await readProjectConfig(projectRoot);
  const briefPath = await resolveBriefPath(projectRoot, config);
  const workflowsDir = await resolveWorkflowsDir(projectRoot, config);

  const sourced: SourcedFile[] = [];
  if (briefPath) {
    try {
      const s = await stat(path.join(projectRoot, briefPath));
      sourced.push({ rel: briefPath, mtimeMs: s.mtimeMs });
    } catch {
      // ignore
    }
  }
  const workflowFiles = workflowsDir
    ? await listWorkflowFiles(projectRoot, workflowsDir)
    : [];
  sourced.push(...workflowFiles);

  const sourceHash = sourced.length > 0 ? computeSourceHash(sourced) : 'empty';

  if (memory) {
    const pinned = findPinnedPlaybook(memory, projectRoot);
    if (pinned && extractSourceHash(pinned.content) === sourceHash) {
      const workflows = parseWorkflowsFromDigest(pinned.content);
      return {
        briefPath,
        workflows,
        sourceHash,
        digest: pinned.content,
        cache: 'hit',
      };
    }
  }

  if (sourced.length === 0) {
    const digest = buildDigestText(undefined, undefined, [], sourceHash);
    return {
      briefPath: undefined,
      workflows: [],
      sourceHash,
      digest,
      cache: 'none',
    };
  }

  let briefBody: string | undefined;
  if (briefPath) {
    try {
      briefBody = await readFile(path.join(projectRoot, briefPath), 'utf8');
    } catch {
      briefBody = undefined;
    }
  }

  const workflows: PlaybookWorkflowEntry[] = [];
  for (const f of workflowFiles) {
    try {
      const raw = await readFile(path.join(projectRoot, f.rel), 'utf8');
      workflows.push(parseWorkflowEntry(f.rel, raw));
    } catch {
      // skip unreadable
    }
  }

  const digest = buildDigestText(briefPath, briefBody, workflows, sourceHash);
  return {
    briefPath,
    workflows,
    sourceHash,
    digest,
    cache: 'built',
  };
}

/** Best-effort catalog recovery from a cached digest (for summary fields). */
export function parseWorkflowsFromDigest(digest: string): PlaybookWorkflowEntry[] {
  const out: PlaybookWorkflowEntry[] = [];
  const re = /^-\s+([^\s(]+)\s+\(`([^`]+)`\):\s*(.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(digest)) !== null) {
    out.push({ name: m[1]!, path: m[2]!, summary: m[3]!.trim() });
  }
  return out;
}

export function buildPlaybookContext(digest: PlaybookDigest | undefined): string {
  if (!digest) return '';
  if (digest.cache === 'none' && digest.workflows.length === 0 && !digest.briefPath) {
    return '';
  }
  // Drop the sourceHash line from the prompt — useful for cache, noise for the model.
  const lines = digest.digest.split('\n');
  if (lines[0]?.startsWith('sourceHash=')) {
    return lines.slice(1).join('\n').trim();
  }
  return digest.digest;
}

export function projectReadyCue(language: 'es' | 'en' | undefined): string {
  if (language === 'es') {
    return 'Listo, proyecto cargado. ¿En qué puedo ayudarte?';
  }
  return 'Project loaded. What can I help you with?';
}
