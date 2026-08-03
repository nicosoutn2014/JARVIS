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
    lines.push(
      `- [${e.freshness}] ${e.agentId} (${ageLabel}): ${e.summary.slice(0, 120)}${
        factPreview ? ` | ${factPreview}` : ''
      }`,
    );
  }
  return lines.join('\n');
}
