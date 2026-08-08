import { AGENT_DISPLAY_NAMES } from '../harness/registry.js';

const SPEC_ID_RE = /\b((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d+)\b/i;

export function extractSpecId(summary: string): string | undefined {
  const m = summary.match(SPEC_ID_RE);
  return m?.[1]?.toUpperCase();
}

/**
 * Cap spoken job notices. Prefer ending on a sentence boundary so the user
 * never hears a mid-clause cut ("Watch: last month 4 of…").
 */
export function truncateSpoken(text: string, max = 280): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= max) return cleaned;
  const slice = cleaned.slice(0, max);
  const ends = ['. ', '! ', '? ', '.\n', '!\n', '?\n']
    .map((sep) => {
      const i = slice.lastIndexOf(sep);
      return i >= 0 ? i + 1 : -1;
    })
    .filter((i) => i >= 0);
  const lastEnd = ends.length > 0 ? Math.max(...ends) : -1;
  if (lastEnd >= Math.floor(max * 0.45)) {
    return slice.slice(0, lastEnd).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace > Math.floor(max * 0.5)) {
    return `${slice.slice(0, lastSpace)}…`;
  }
  return `${slice.slice(0, max - 1)}…`;
}

function spokenBudget(agentId: string): number {
  // Board stats / web digests list several facts; 280 clips mid-list ("…unified data…").
  if (agentId === 'stats' || agentId === 'web') return 720;
  return 280;
}

/** User-facing notice when a background job is cancelled. Always English. */
export function jobCancelledNotice(options: {
  agentId: string;
  /** Ignored — Jarvis user-facing notices are always English. */
  language?: 'es' | 'en' | undefined;
}): string {
  const label = AGENT_DISPLAY_NAMES[options.agentId] ?? options.agentId;
  return `Cancelled the ${label} job.`;
}

/** User-facing completion notice after an async delegate job finishes. Always English. */
export function jobCompletionNotice(options: {
  agentId: string;
  ok: boolean;
  summary: string;
  /** Ignored — Jarvis user-facing notices are always English. */
  language?: 'es' | 'en' | undefined;
}): string {
  const label = AGENT_DISPLAY_NAMES[options.agentId] ?? options.agentId;
  const summary = truncateSpoken(options.summary, spokenBudget(options.agentId));

  if (!options.ok) {
    if (/^cancell?ed\b/i.test(summary)) {
      return jobCancelledNotice({ agentId: options.agentId });
    }
    return `${label} hit a snag: ${summary || 'no detail'}. Say the word if you want a retry.`;
  }

  if (options.agentId === 'spec') {
    const id = extractSpecId(options.summary);
    // Prefer the specialist's own spoken summary when present.
    if (summary && !/^verified\b/i.test(summary) && summary.length > 12) {
      return summary.startsWith('Done') ? summary : `Done. ${summary}`;
    }
    return id
      ? `Done. Spec ${id} is ready. Review it and we can implement when you want.`
      : `Done. Spec is ready. Review it and we can implement when you want.`;
  }

  return summary
    ? `${label} is back. ${summary}`
    : `${label} is back. Check the panel if you want the detail.`;
}
