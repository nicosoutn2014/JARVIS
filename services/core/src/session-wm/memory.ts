import {
  SessionWorkingMemorySchema,
  type ChatMessage,
  type SessionWmLane,
  type SessionWmLaneEntry,
  type SessionWorkingMemory,
} from '@jarvis/contracts';
import { compactFinding, FOLDED_MARKER } from '../chat/tool-checkpoint.js';

/** Dig-in / evidence tools worth keeping in the Jarvis lane. */
const DIG_IN_TOOLS = new Set([
  'mongo_query',
  'mongo_schema',
  'cloudwatch_logs',
  'sentry_issues',
  'stats_snapshot',
  'stats_concept',
  'stats_collect',
  'ops_brief',
  'brain_search',
  'brain_query',
  'brain_neighbors',
  'brain_path',
  'present_result',
  'mail_inbox',
  'git_status',
  'git_diff',
  'git_log',
  'read_service_logs',
  'search_text',
  'read_file',
  'read_attachment',
  'list_files',
]);

const LARGE_BODY_TOOLS = new Set(['mongo_query', 'cloudwatch_logs', 'sentry_issues', 'ops_brief']);

const JARVIS_LANE_CHARS = 12_000;
const AGENT_LANE_CHARS = 8_000;
const SUMMARY_CHARS = 280;
const LARGE_BODY_CHARS = 3_000;
const DELEGATE_RESULT_BODY_CHARS = 6_000;
const SMALL_BODY_CHARS = 600;

export function emptySessionWorkingMemory(sessionId: string): SessionWorkingMemory {
  return SessionWorkingMemorySchema.parse({
    sessionId,
    updatedAt: new Date().toISOString(),
    jarvis: { entries: [] },
    agents: {},
  });
}

export function cloneSessionWorkingMemory(wm: SessionWorkingMemory): SessionWorkingMemory {
  return SessionWorkingMemorySchema.parse(structuredClone(wm));
}

function laneChars(lane: SessionWmLane): number {
  return lane.entries.reduce((sum, e) => sum + e.summary.length + e.body.length + 24, 0);
}

function trimLane(lane: SessionWmLane, maxChars: number): SessionWmLane {
  const entries = [...lane.entries];
  while (entries.length > 1 && laneChars({ entries }) > maxChars) {
    entries.shift();
  }
  // Still over with one entry — hard-trim the body.
  if (entries.length === 1 && laneChars({ entries }) > maxChars) {
    const only = entries[0]!;
    const room = Math.max(200, maxChars - only.summary.length - 48);
    entries[0] = { ...only, body: compactFinding(only.body, room) };
  }
  return { entries };
}

function touch(wm: SessionWorkingMemory): SessionWorkingMemory {
  return { ...wm, updatedAt: new Date().toISOString() };
}

export function appendJarvisEntry(
  wm: SessionWorkingMemory,
  entry: Omit<SessionWmLaneEntry, 'at'> & { at?: string },
): SessionWorkingMemory {
  const next: SessionWmLaneEntry = {
    ...entry,
    at: entry.at ?? new Date().toISOString(),
    body: entry.body ?? '',
  };
  const jarvis = trimLane({ entries: [...wm.jarvis.entries, next] }, JARVIS_LANE_CHARS);
  return touch({ ...wm, jarvis });
}

export function appendAgentEntry(
  wm: SessionWorkingMemory,
  agentId: string,
  entry: Omit<SessionWmLaneEntry, 'at'> & { at?: string },
): SessionWorkingMemory {
  const next: SessionWmLaneEntry = {
    ...entry,
    at: entry.at ?? new Date().toISOString(),
    body: entry.body ?? '',
    agentId,
  };
  const prior = wm.agents[agentId]?.entries ?? [];
  const lane = trimLane({ entries: [...prior, next] }, AGENT_LANE_CHARS);
  return touch({
    ...wm,
    agents: { ...wm.agents, [agentId]: lane },
  });
}

export function sessionWmHasWork(wm: SessionWorkingMemory | undefined): boolean {
  if (!wm) return false;
  if (wm.jarvis.entries.length > 0) return true;
  return Object.values(wm.agents).some((l) => l.entries.length > 0);
}

/** Build a dig_in entry from this turn's tool messages; undefined if none. */
export function buildDigInEntry(options: {
  userMessage: string;
  messages: readonly ChatMessage[];
}): SessionWmLaneEntry | undefined {
  const findings: Array<{ name: string; body: string }> = [];
  for (const m of options.messages) {
    const folded = m.role === 'system' && m.name === FOLDED_MARKER;
    if (m.role === 'tool') {
      const name = (m.name ?? 'tool').trim() || 'tool';
      if (!DIG_IN_TOOLS.has(name) && name !== 'delegate') continue;
      // Skip delegate itself here — briefs/results are written on job paths.
      if (name === 'delegate') continue;
      const body = m.content.trim();
      if (body === '') continue;
      const cap = LARGE_BODY_TOOLS.has(name) ? LARGE_BODY_CHARS : SMALL_BODY_CHARS;
      findings.push({ name, body: compactFinding(body, cap) });
    } else if (folded) {
      const body = m.content.trim();
      if (body !== '') {
        findings.push({ name: 'compacted', body: compactFinding(body, LARGE_BODY_CHARS) });
      }
    }
  }
  if (findings.length === 0) return undefined;

  const lines: string[] = [];
  let used = 0;
  for (let i = findings.length - 1; i >= 0; i--) {
    const f = findings[i]!;
    const line = `${f.name}: ${f.body}`;
    if (used + line.length + 1 > LARGE_BODY_CHARS * 2 && lines.length > 0) break;
    lines.unshift(line);
    used += line.length + 1;
  }

  const question = compactFinding(options.userMessage, SUMMARY_CHARS);
  return {
    at: new Date().toISOString(),
    kind: 'dig_in',
    summary: `Dig-in: ${question}`,
    body: lines.join('\n'),
  };
}

export function buildDelegateBriefEntry(options: {
  agentId: string;
  goal: string;
  context?: string;
  jobId?: string;
}): { agent: SessionWmLaneEntry; jarvisNote: SessionWmLaneEntry } {
  const goal = compactFinding(options.goal, SUMMARY_CHARS);
  const ctx = options.context ? compactFinding(options.context, LARGE_BODY_CHARS) : '';
  const agent: SessionWmLaneEntry = {
    at: new Date().toISOString(),
    kind: 'delegate_brief',
    summary: `Brief: ${goal}`,
    body: ctx,
    agentId: options.agentId,
    ...(options.jobId !== undefined ? { jobId: options.jobId } : {}),
  };
  const jarvisNote: SessionWmLaneEntry = {
    at: agent.at,
    kind: 'note',
    summary: `Delegated ${options.agentId}: ${goal}`,
    body: ctx,
    agentId: options.agentId,
    ...(options.jobId !== undefined ? { jobId: options.jobId } : {}),
  };
  return { agent, jarvisNote };
}

export function buildDelegateResultEntry(options: {
  agentId: string;
  goal: string;
  summary: string;
  body?: string;
  jobId?: string;
}): { agent: SessionWmLaneEntry; jarvisMirror: SessionWmLaneEntry } {
  const goal = compactFinding(options.goal, SUMMARY_CHARS);
  const summary = compactFinding(options.summary, SUMMARY_CHARS);
  const body = compactFinding(options.body ?? options.summary, DELEGATE_RESULT_BODY_CHARS);
  const agent: SessionWmLaneEntry = {
    at: new Date().toISOString(),
    kind: 'delegate_result',
    summary: `Result: ${summary}`,
    body: `Goal: ${goal}\n${body}`,
    agentId: options.agentId,
    ...(options.jobId !== undefined ? { jobId: options.jobId } : {}),
  };
  const jarvisMirror: SessionWmLaneEntry = {
    ...agent,
    summary: `${options.agentId} → ${summary}`,
  };
  return { agent, jarvisMirror };
}

export function formatJarvisLaneForPrompt(wm: SessionWorkingMemory | undefined): string {
  if (!wm || wm.jarvis.entries.length === 0) return '';
  const lines = [
    'Session working memory (this chat — reuse for follow-ups, present_result, enrich).',
    'Do not re-run mongo_schema/mongo_query from zero for the same dig-in unless the user asks refresh/now or starts a new dig-in.',
    'Prior chats may appear separately as light episodic memories — those are not live rows.',
    '',
  ];
  for (const e of wm.jarvis.entries) {
    const who = e.agentId ? ` [${e.agentId}]` : '';
    lines.push(`- (${e.kind})${who} ${e.summary}`);
    if (e.body.trim() !== '') lines.push(`  ${e.body}`);
  }
  return lines.join('\n');
}

export function formatAgentLaneForPrompt(
  wm: SessionWorkingMemory | undefined,
  agentId: string,
): string {
  const lane = wm?.agents[agentId];
  if (!lane || lane.entries.length === 0) return '';
  const lines = [
    `Session lane for agent "${agentId}" (this chat only).`,
    'You do not see the user↔Jarvis conversation. Reuse your prior briefs/outputs below; do not re-discover from zero unless the new goal contradicts them.',
    '',
  ];
  for (const e of lane.entries) {
    lines.push(`- (${e.kind}) ${e.summary}`);
    if (e.body.trim() !== '') lines.push(`  ${e.body}`);
  }
  return lines.join('\n');
}

/** Short episodic text for project memory when a worked session closes. */
export function buildEpisodicFlushText(options: {
  wm: SessionWorkingMemory;
  history: readonly ChatMessage[];
}): string | undefined {
  if (!sessionWmHasWork(options.wm) && options.history.length < 2) return undefined;
  const bits: string[] = [];
  const recentJarvis = options.wm.jarvis.entries.slice(-4);
  for (const e of recentJarvis) {
    bits.push(`${e.kind}: ${e.summary}`);
  }
  for (const [agentId, lane] of Object.entries(options.wm.agents)) {
    const last = lane.entries.at(-1);
    if (last) bits.push(`${agentId}: ${last.summary}`);
  }
  const turns = options.history.slice(-4).map((m) => `${m.role}: ${m.content.slice(0, 120)}`);
  if (bits.length === 0 && turns.length === 0) return undefined;
  const body = [
    'Prior chat session (light recall — not live data):',
    ...bits.map((b) => `- ${b}`),
    ...(turns.length > 0 ? ['Recent turns:', ...turns.map((t) => `- ${t}`)] : []),
  ].join('\n');
  return compactFinding(body, 900);
}
