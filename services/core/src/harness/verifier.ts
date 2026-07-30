import { access, readFile } from 'node:fs/promises';
import {
  VerificationResultSchema,
  type CriterionResult,
  type TaskPlan,
  type VerificationResult,
} from '@jarvis/contracts';
import { resolveContainedFile } from '@jarvis/project-sandbox';

export interface ExecutionEvidence {
  assistantText: string;
  toolNames: string[];
  toolErrors: string[];
  deniedTools: string[];
  cancelled: boolean;
  stepsCompleted: number;
  maxStepsHit: boolean;
}

/**
 * Check success criteria against the filesystem and recorded tool evidence.
 *
 * The agent's own prose is never treated as proof. A criterion the harness
 * cannot check objectively is reported `unverifiable`, which keeps the overall
 * outcome out of `passed` — otherwise an agent that did nothing but claim
 * success would verify clean.
 *
 * Objectively checkable forms:
 * - `file_exists:<relpath>`
 * - `file_contains:<relpath>:<substring>`
 * - `tool_used:<toolName>`
 * - `no_tool_errors`
 * - a bare project-relative path with an extension (treated as file_exists)
 *
 * Anything else — including `assistant_mentions:` — is `unverifiable`.
 */
export async function verifyPlan(
  projectRoot: string,
  plan: TaskPlan,
  evidence: ExecutionEvidence,
): Promise<VerificationResult> {
  const criteria: CriterionResult[] = [];

  for (const criterion of plan.successCriteria) {
    criteria.push(await checkCriterion(projectRoot, criterion, evidence));
  }

  if (evidence.cancelled) {
    criteria.push({ criterion: 'not_cancelled', status: 'unmet', evidence: 'Run was cancelled' });
  }
  if (evidence.maxStepsHit) {
    criteria.push({
      criterion: 'within_max_steps',
      status: 'unmet',
      evidence: `Stopped after ${String(evidence.stepsCompleted)} tool steps`,
    });
  }

  const anyUnmet = criteria.some((c) => c.status === 'unmet');
  const objectivelyMet = criteria.filter((c) => c.status === 'met').length;
  const unverifiable = criteria.filter((c) => c.status === 'unverifiable').length;

  const outcome = anyUnmet
    ? 'failed'
    : objectivelyMet > 0 && unverifiable === 0
      ? 'passed'
      : 'unverified';

  const summary =
    outcome === 'passed'
      ? `Verified: ${plan.goal}`
      : outcome === 'failed'
        ? `Verification failed for: ${plan.goal}`
        : `Could not verify: ${plan.goal} — ${String(unverifiable)} criterion(s) are not machine-checkable` +
          (objectivelyMet === 0 ? ' and nothing objective was checked' : '');

  return VerificationResultSchema.parse({ outcome, criteria, summary });
}

async function checkCriterion(
  projectRoot: string,
  criterion: string,
  evidence: ExecutionEvidence,
): Promise<CriterionResult> {
  if (criterion === 'no_tool_errors') {
    const clean = evidence.toolErrors.length === 0 && evidence.deniedTools.length === 0;
    return {
      criterion,
      status: clean ? 'met' : 'unmet',
      evidence: clean
        ? 'No tool errors'
        : `errors=${evidence.toolErrors.join('; ')} denied=${evidence.deniedTools.join('; ')}`,
    };
  }

  if (criterion.startsWith('tool_used:')) {
    const wanted = criterion.slice('tool_used:'.length).trim();
    const used = evidence.toolNames.includes(wanted);
    return {
      criterion,
      status: used ? 'met' : 'unmet',
      evidence: used
        ? `${wanted} was invoked`
        : `tools invoked: ${evidence.toolNames.join(', ') || 'none'}`,
    };
  }

  if (criterion.startsWith('file_exists:')) {
    const rel = criterion.slice('file_exists:'.length).trim();
    return await checkFileExists(projectRoot, criterion, rel);
  }

  if (criterion.startsWith('file_contains:')) {
    const rest = criterion.slice('file_contains:'.length);
    const colon = rest.indexOf(':');
    if (colon === -1) {
      return { criterion, status: 'unmet', evidence: 'malformed file_contains criterion' };
    }
    const rel = rest.slice(0, colon).trim();
    const needle = rest.slice(colon + 1);
    try {
      const abs = await resolveContainedFile(projectRoot, rel);
      const text = await readFile(abs, 'utf8');
      const found = text.includes(needle);
      return {
        criterion,
        status: found ? 'met' : 'unmet',
        evidence: found ? `found in ${rel}` : `not found in ${rel}`,
      };
    } catch (err: unknown) {
      return {
        criterion,
        status: 'unmet',
        evidence: err instanceof Error ? err.message : 'read_failed',
      };
    }
  }

  // A bare project-relative path is an implicit file_exists.
  if (/^[\w./-]+\.\w+$/.test(criterion)) {
    return await checkFileExists(projectRoot, criterion, criterion);
  }

  if (criterion.startsWith('assistant_mentions:')) {
    const needle = criterion.slice('assistant_mentions:'.length).trim().toLowerCase();
    const mentioned = evidence.assistantText.toLowerCase().includes(needle);
    return {
      criterion,
      status: 'unverifiable',
      evidence: mentioned
        ? 'the agent said this, which is not evidence the work happened'
        : 'not mentioned by the agent',
    };
  }

  return {
    criterion,
    status: 'unverifiable',
    evidence: 'no objective check available for this criterion',
  };
}

async function checkFileExists(
  projectRoot: string,
  criterion: string,
  rel: string,
): Promise<CriterionResult> {
  try {
    const abs = await resolveContainedFile(projectRoot, rel);
    await access(abs);
    return { criterion, status: 'met', evidence: rel };
  } catch (err: unknown) {
    return {
      criterion,
      status: 'unmet',
      evidence: err instanceof Error ? err.message : 'missing',
    };
  }
}
