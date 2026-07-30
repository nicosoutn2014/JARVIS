import { loadAgentPrompt, type AgentPrompt } from '../agents/load.js';

/**
 * The Jarvis system prompt lives in `agents/jarvis/system.md`, not here, so a
 * prompt change is a reviewable diff and the version that produced a run can be
 * audited. See agents/README.md.
 */
export function jarvisPrompt(): AgentPrompt {
  return loadAgentPrompt('jarvis');
}

export function buildProjectContext(displayName: string, rootPath: string): string {
  return `Active project: ${displayName}\nProject root (canonical): ${rootPath}\nOnly paths under this root are reachable via tools. Writes and commands require user approval.`;
}
