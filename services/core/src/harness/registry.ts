import { AgentDefinitionSchema, type AgentDefinition } from '@jarvis/contracts';

/**
 * Built-in agent registry. Prompt bodies live under agents/<id>/system.md;
 * definitions here carry purpose, model profile, allowlists, and budgets.
 *
 * Only Jarvis (orchestrator) may select and run these agents via `delegate`.
 * Agents have no delegation tools — recursive agent-to-agent calls are impossible.
 */
const BRAIN_TOOLS = ['brain_query', 'brain_neighbors', 'brain_path', 'brain_search'] as const;
const MEMORY_TOOLS = ['memory_search', 'memory_propose', 'memory_forget', 'memory_update'] as const;
const DEV_TOOLS = [
  'git_status',
  'git_diff',
  'git_log',
  'create_branch',
  'stage_files',
  'create_commit',
  'run_tests',
  'start_service',
  'stop_service',
  'read_service_logs',
] as const;
const DEV_READ_TOOLS = ['git_status', 'git_diff', 'git_log'] as const;
const CODE_READ_TOOLS = ['list_files', 'read_file', 'search_text'] as const;
/** Only the `web` agent may browse — keeps project readers/writers offline. */
const WEB_TOOLS = ['browser_session'] as const;

const DEFINITIONS: AgentDefinition[] = [
  AgentDefinitionSchema.parse({
    id: 'jarvis',
    purpose:
      'User-facing companion + orchestrator: in-turn dig-ins with local tools; delegate fire-and-forget / write packages.',
    // Kimi K2.7 Code via OpenCode Go; runtime falls back to local if no API key.
    modelProfileId: 'opencode-kimi',
    allowedTools: [
      'find_project',
      'select_project',
      'memory_search',
      'save_conversation',
      'delegate',
      'cancel_job',
      'stats_mark_briefed',
      'stats_hud',
      'mail_inbox',
      'mail_triage',
      'ops_brief',
      'autonomy_ledger',
      'sentry_issues',
      // Companion dig-ins — answer follow-ups in-turn without re-delegating.
      'session_dossier',
      'stats_snapshot',
      'stats_concept',
      'stats_collect',
      'mongo_query',
      ...DEV_READ_TOOLS,
      'read_service_logs',
      ...BRAIN_TOOLS,
      ...CODE_READ_TOOLS,
    ],
    // Companion dig-ins (mongo / Sentry / code / brain) need headroom; chat
    // `runChat` uses this as maxToolRounds. Not unlimited — soft-stop + continue.
    maxSteps: 48,
    timeoutMs: 480_000,
  }),
  AgentDefinitionSchema.parse({
    id: 'coding',
    purpose: 'Implement and modify code inside the active project (Developer).',
    // Code-tuned cloud model; falls back to local when OpenCode is offline.
    modelProfileId: 'opencode-kimi',
    allowedTools: [
      ...CODE_READ_TOOLS,
      'write_patch',
      'rename_path',
      'run_command',
      ...BRAIN_TOOLS,
      'memory_search',
      'memory_propose',
      ...DEV_TOOLS,
    ],
    maxSteps: 10,
    timeoutMs: 240_000,
  }),
  AgentDefinitionSchema.parse({
    id: 'architecture',
    purpose: 'Read-only architectural analysis of the active project.',
    modelProfileId: 'jarvis-local',
    allowedTools: [
      ...CODE_READ_TOOLS,
      ...BRAIN_TOOLS,
      'memory_search',
      ...DEV_READ_TOOLS,
    ],
    maxSteps: 8,
    timeoutMs: 180_000,
  }),
  AgentDefinitionSchema.parse({
    id: 'documentation',
    purpose: 'Draft or update project documentation.',
    // Prose + structure: prefer cloud flash (same family as Spec); falls back local.
    modelProfileId: 'opencode-deepseek-free',
    allowedTools: [
      ...CODE_READ_TOOLS,
      'write_patch',
      'rename_path',
      ...BRAIN_TOOLS,
      'memory_search',
      'memory_propose',
      ...DEV_READ_TOOLS,
    ],
    maxSteps: 8,
    timeoutMs: 180_000,
  }),
  AgentDefinitionSchema.parse({
    id: 'spec',
    purpose:
      'Write SDD feature specs under specs/ only (01–04 + index). Never implement product code.',
    // Prefer cloud flash when available — local Ollama being down used to make
    // async jobs "succeed" empty in milliseconds.
    modelProfileId: 'opencode-deepseek-free',
    allowedTools: [
      ...CODE_READ_TOOLS,
      'write_patch',
      'rename_path',
      'run_command',
      ...BRAIN_TOOLS,
      'memory_search',
    ],
    // Spec FEATs often need many read_file rounds across BO UI + API.
    // 50/4min was still timing out mid-explore (see job logs).
    maxSteps: 100,
    timeoutMs: 720_000,
  }),
  AgentDefinitionSchema.parse({
    id: 'discovery',
    purpose: 'Search and explain knowledge in the project brain and related files.',
    modelProfileId: 'opencode-deepseek-free',
    allowedTools: [...BRAIN_TOOLS, 'memory_search', 'list_files', 'read_file'],
    // Brain → file chase needs many read rounds; 8 was cutting answers short.
    maxSteps: 48,
    timeoutMs: 480_000,
  }),
  AgentDefinitionSchema.parse({
    id: 'stats',
    purpose:
      'Project ops metrics from collected snapshots (bookings, revenue, Sentry, stores, inbox) plus local git/logs fallback.',
    modelProfileId: 'opencode-deepseek-free',
    allowedTools: [
      'stats_snapshot',
      'stats_concept',
      'stats_hud',
      'stats_collect',
      'mongo_query',
      'mail_inbox',
      'autonomy_ledger',
      'sentry_issues',
      'ops_brief',
      ...BRAIN_TOOLS,
      'memory_search',
      'git_log',
      'git_status',
      'read_service_logs',
      'list_files',
      'read_file',
    ],
    // Snapshot → concept → HUD → optional collect/logs needs more than a brief.
    // 8 was killing digs (e.g. unread mail / support expand) mid-flight.
    maxSteps: 32,
    timeoutMs: 360_000,
  }),
  AgentDefinitionSchema.parse({
    id: 'web',
    purpose:
      'Public web research via browser_session only. Must not send project/private data outbound.',
    modelProfileId: 'opencode-deepseek-free',
    allowedTools: [...WEB_TOOLS],
    maxSteps: 6,
    timeoutMs: 180_000,
  }),
];

const BY_ID = new Map(DEFINITIONS.map((d) => [d.id, d]));

/** UI-facing labels (coding → Developer). */
export const AGENT_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  jarvis: 'Jarvis',
  coding: 'Developer',
  architecture: 'Architecture',
  documentation: 'Documentation',
  discovery: 'Discovery',
  stats: 'Stats',
  spec: 'Spec',
  web: 'Web',
};

export function listAgentDefinitions(): readonly AgentDefinition[] {
  return DEFINITIONS;
}

export function getAgentDefinition(id: string): AgentDefinition {
  const found = BY_ID.get(id);
  if (!found) {
    throw new Error(`Unknown agent: ${id}`);
  }
  return found;
}

/** Specialist agents the planner / delegate may select (Jarvis itself is not a target). */
export function listDelegatableAgents(): readonly AgentDefinition[] {
  return DEFINITIONS.filter((d) => d.id !== 'jarvis');
}
