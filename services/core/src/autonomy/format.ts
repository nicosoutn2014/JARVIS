/** Briefing / HUD line for a Spec that addresses a Sentry issue. */
export function formatFixResolvesLine(fixId: string, issueTitle: string): string {
  const id = fixId.trim().toUpperCase();
  const title = issueTitle.replace(/\s+/g, ' ').trim() || 'Sentry issue';
  const clipped = title.length > 120 ? `${title.slice(0, 119)}…` : title;
  return `${id}: resolves ${clipped}`;
}

export function extractFixIdFromText(text: string): string | undefined {
  const m = text.match(/\b((?:FEAT|FIX|HFX|REF|CHORE|DOCS|TEST)-\d+)\b/i);
  return m?.[1]?.toUpperCase();
}
