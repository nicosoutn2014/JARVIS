/**
 * Shared success / failure verdict for async specialist jobs.
 * Prefer filesystem + tool evidence for writers; structured JSON for all.
 */

import type { SpecialistResult } from './specialist-result.js';

const MUTATION_TOOLS = new Set([
  'write_patch',
  'rename_path',
  'run_command',
  'create_branch',
  'stage_files',
  'create_commit',
]);

const READ_ONLY_TOOLS = new Set([
  'list_files',
  'read_file',
  'search_text',
  'brain_search',
  'brain_query',
  'brain_neighbors',
  'brain_path',
  'memory_search',
  'git_status',
  'git_diff',
  'git_log',
  'read_service_logs',
  'browser_session',
]);

export interface JobOutcomeInput {
  agentId: string;
  /** Writers get FS/mutation checks; informational agents trust structured result + tools. */
  isWriter: boolean;
  cancelled: boolean;
  toolErrors: string[];
  maxStepsHit: boolean;
  modelError?: string;
  assistantText: string;
  toolResults: Array<{ name: string; status: string }>;
  evidenceToolCalls: number;
  /** Parsed close-out JSON from the specialist (optional). */
  result?: SpecialistResult;
  /** Optional filesystem / goal verification (writers only). */
  verify?: { ok: boolean; detail: string };
}

export interface JobOutcome {
  ok: boolean;
  /** Why it failed (or soft note). Used for summary when !ok. */
  reason?: string;
  /** Spoken / UI summary when ok (prefer structured result.summary). */
  summary?: string;
  wroteSomething: boolean;
  mutated: boolean;
}

export function toolMutated(toolResults: Array<{ name: string; status: string }>): boolean {
  return toolResults.some((t) => MUTATION_TOOLS.has(t.name) && t.status === 'ok');
}

export function toolWrotePatch(toolResults: Array<{ name: string; status: string }>): boolean {
  return toolResults.some((t) => t.name === 'write_patch' && t.status === 'ok');
}

function okOutcome(
  summary: string | undefined,
  wroteSomething: boolean,
  mutated: boolean,
): JobOutcome {
  return {
    ok: true,
    wroteSomething,
    mutated,
    ...(summary !== undefined && summary.trim() !== '' ? { summary } : {}),
  };
}

export function evaluateJobOutcome(input: JobOutcomeInput): JobOutcome {
  const wroteSomething = toolWrotePatch(input.toolResults);
  const mutated = toolMutated(input.toolResults);
  const empty =
    input.assistantText.trim() === '' &&
    input.toolResults.length === 0 &&
    input.evidenceToolCalls === 0;
  const result = input.result;

  if (input.cancelled) {
    return { ok: false, reason: 'Cancelled', wroteSomething, mutated };
  }
  if (input.modelError !== undefined && input.modelError.trim() !== '') {
    return { ok: false, reason: input.modelError.trim(), wroteSomething, mutated };
  }
  if (input.maxStepsHit) {
    return {
      ok: false,
      reason: 'max_steps: Agent stopped before finishing',
      wroteSomething,
      mutated,
    };
  }
  if (empty) {
    return {
      ok: false,
      reason: `Specialist ${input.agentId} failed before producing any work (model error or unavailable).`,
      wroteSomething,
      mutated,
    };
  }

  if (result?.status === 'failed') {
    const err = result.errors[0] ?? result.summary;
    return { ok: false, reason: err, wroteSomething, mutated };
  }

  if (input.isWriter) {
    if (input.verify && !input.verify.ok) {
      return { ok: false, reason: input.verify.detail, wroteSomething, mutated };
    }

    if (input.agentId === 'spec') {
      if (!wroteSomething) {
        return {
          ok: false,
          reason: 'Spec agent finished without writing any files under specs/.',
          wroteSomething,
          mutated,
        };
      }
      return okOutcome(result?.summary, wroteSomething, mutated);
    }

    if (input.agentId === 'coding' || input.agentId === 'documentation') {
      if (!mutated) {
        const onlyReads = input.toolResults.every(
          (t) => READ_ONLY_TOOLS.has(t.name) || t.status !== 'ok',
        );
        return {
          ok: false,
          reason: onlyReads
            ? 'Developer finished without changing anything (only read/list tools ran).'
            : 'Developer finished without a successful write/command.',
          wroteSomething,
          mutated,
        };
      }
      if (input.toolErrors.length > 0 && result?.status !== 'done' && result?.status !== 'partial') {
        const last = input.toolErrors.slice(-3).join('; ');
        return { ok: false, reason: `Tool errors: ${last}`, wroteSomething, mutated };
      }
      return okOutcome(result?.summary, wroteSomething, mutated);
    }
  }

  // Informational agents (web, discovery, stats, architecture): no FS verify.
  const toolOk = input.toolResults.some((t) => t.status === 'ok');
  if (input.toolErrors.length > 0 && !toolOk) {
    const last = input.toolErrors.slice(-3).join('; ');
    return { ok: false, reason: `Tool errors: ${last}`, wroteSomething, mutated };
  }
  if (result?.status === 'partial') {
    return okOutcome(result.summary, wroteSomething, mutated);
  }
  if (!toolOk && result?.status !== 'done') {
    return {
      ok: false,
      reason: `Specialist ${input.agentId} finished without successful tool use.`,
      wroteSomething,
      mutated,
    };
  }
  if (input.toolErrors.length > 0 && result?.status !== 'done') {
    const last = input.toolErrors.slice(-3).join('; ');
    return { ok: false, reason: `Tool errors: ${last}`, wroteSomething, mutated };
  }

  return okOutcome(result?.summary, wroteSomething, mutated);
}
