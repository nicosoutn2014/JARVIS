import type { DossierEntryView } from '@jarvis/contracts';

/**
 * Compact dossier index for the Jarvis system prompt — pointers only.
 * Full facts come from session_dossier / stats_snapshot tools.
 */
export function formatDossierIndexForPrompt(entries: DossierEntryView[], max = 8): string {
  if (entries.length === 0) return '';
  const lines = [
    'Specialist dossier (durable working-set from recent jobs). Prefer reuse when freshness is fresh/aging; refresh or delegate when stale or the user asks for “now/update”.',
    'Call session_dossier for facts, or stats_snapshot / stats_concept for board numbers without re-delegating Stats.',
  ];
  for (const e of entries.slice(0, max)) {
    const ageMin = Math.round(e.ageMs / 60_000);
    const ageLabel = ageMin < 120 ? `${String(ageMin)}m ago` : `${String(Math.round(ageMin / 60))}h ago`;
    const factPreview = e.facts
      .filter((f) => f.key !== 'artifact')
      .slice(0, 3)
      .map((f) => `${f.key}=${String(f.value)}`)
      .join(', ');
    const hasOutput = e.data?.['output'] !== undefined;
    lines.push(
      `- [${e.freshness}] ${e.agentId} (${ageLabel}): ${e.summary.slice(0, 120)}${
        factPreview ? ` | ${factPreview}` : ''
      }${hasOutput ? ' | reusable output in session_dossier' : ''}`,
    );
  }
  return lines.join('\n');
}

export function formatDossierToolHint(entries: readonly DossierEntryView[]): string {
  if (entries.length === 0) {
    return 'No dossier entries (or all stale). Delegate or refresh the specialist.';
  }
  if (entries.some((e) => e.data?.['output'] !== undefined)) {
    return (
      'entries[].data.output is the specialist deliverable. ' +
      'Call present_result(kind=markdown) to show it in the HUD. ' +
      'Do not re-delegate to reproduce a fresh/aging output.'
    );
  }
  return (
    'Use facts/summary when freshness is fresh or aging. ' +
    'If stale, or user asks for current numbers, call stats_snapshot/stats_collect or delegate.'
  );
}
