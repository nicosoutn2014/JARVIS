/**
 * Build a short, user-facing job summary.
 * Failures prefer structured errors over the agent's opening monologue.
 * When prose is needed, keep the *tail* (conclusion), not the prefix.
 */

export function excerptHead(text: string, max = 800): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1)}…`;
}

/** True when the "answer" is a leaked tool-call JSON blob, not prose. */
export function looksLikeLeakedToolJson(text: string): boolean {
  const t = text.trim();
  if (!t.startsWith('{') || !t.includes('"name"')) return false;
  return /"arguments"\s*:|"parameters"\s*:/.test(t);
}

/** Keep the end of a long assistant stream (last useful sentences). */
export function excerptTail(text: string, max = 800): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const slice = trimmed.slice(-(max - 1));
  const boundary = slice.search(/(?<=[.!?…])\s+\S/);
  const body = boundary > 0 && boundary < slice.length / 2 ? slice.slice(boundary + 1) : slice;
  return `…${body.trimStart()}`;
}

export interface BuildJobSummaryInput {
  agentId: string;
  ok: boolean;
  cancelled: boolean;
  maxStepsHit: boolean;
  maxSteps: number;
  modelError?: string;
  toolErrors: string[];
  wroteSomething: boolean;
  empty: boolean;
  assistantText: string;
  toolResultCount: number;
}

export function buildJobSummary(input: BuildJobSummaryInput): string {
  if (input.ok) {
    const prose = input.assistantText.trim();
    if (prose !== '') return excerptTail(prose, 1_600);
    return `Specialist ${input.agentId} finished with ${String(input.toolResultCount)} tool result(s).`;
  }

  if (input.cancelled) return 'Cancelled';

  if (input.modelError !== undefined && input.modelError.trim() !== '') {
    return excerptHead(input.modelError.trim(), 400);
  }

  if (input.maxStepsHit) {
    return `max_steps: Agent stopped after ${String(input.maxSteps)} steps`;
  }

  if (input.toolErrors.length > 0) {
    const last = input.toolErrors.slice(-3).join('; ');
    return excerptHead(`Tool errors: ${last}`, 400);
  }

  if (input.empty) {
    return `Specialist ${input.agentId} failed before producing any work (model error or unavailable).`;
  }

  if (input.agentId === 'spec' && !input.wroteSomething) {
    return 'Spec agent finished without writing any files under specs/.';
  }

  const prose = input.assistantText.trim();
  if (prose !== '') return excerptTail(prose, 400);

  return `Specialist ${input.agentId} failed.`;
}
