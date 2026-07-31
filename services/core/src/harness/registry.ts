import { AgentDefinitionSchema, type AgentDefinition } from '@jarvis/contracts';

/**
 * Built-in agent registry. Prompt bodies live under agents/<id>/system.md;
 * definitions here carry purpose, model profile, allowlists, and budgets.
 *
 * Only Jarvis (orchestrator) may select and run these agents. Agents have no
 * delegation tools — recursive agent-to-agent calls are impossible by design.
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

const DEFINITIONS: AgentDefinition[] = [
  AgentDefinitionSchema.parse({
    id: 'jarvis',
    purpose: 'User-facing orchestrator: chat, plan, and delegate to specialist agents.',
    modelProfileId: 'jarvis-local',
    allowedTools: [
      'list_files',
      'read_file',
      'search_text',
      'write_patch',
      'run_command',
      ...BRAIN_TOOLS,
      ...MEMORY_TOOLS,
      ...DEV_TOOLS,
    ],
    maxSteps: 8,
    timeoutMs: 180_000,
  }),
  AgentDefinitionSchema.parse({
    id: 'coding',
    purpose: 'Implement and modify code inside the active project.',
    modelProfileId: 'jarvis-local',
    allowedTools: [
      'list_files',
      'read_file',
      'search_text',
      'write_patch',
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
      'list_files',
      'read_file',
      'search_text',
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
    modelProfileId: 'jarvis-local',
    allowedTools: [
      'list_files',
      'read_file',
      'search_text',
      'write_patch',
      ...BRAIN_TOOLS,
      'memory_search',
      'memory_propose',
      ...DEV_READ_TOOLS,
    ],
    maxSteps: 8,
    timeoutMs: 180_000,
  }),
];

const BY_ID = new Map(DEFINITIONS.map((d) => [d.id, d]));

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

/** Specialist agents the planner may select (Jarvis itself is not a plan target). */
export function listDelegatableAgents(): readonly AgentDefinition[] {
  return DEFINITIONS.filter((d) => d.id !== 'jarvis');
}
