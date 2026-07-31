/**
 * Split spoken text into sentence-sized chunks for Kokoro.
 *
 * ADR 0006: Kokoro's `stream: true` does not deliver incremental audio — the
 * whole body arrives at the end. Issuing one request per sentence cuts time to
 * first audio roughly in half and lets playback of sentence N cover synthesis
 * of N+1.
 */
export function splitSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned === '') return [];

  // Do not put U+2026 next to `?` inside a character class — JS treats `?…` as a range.
  const parts = cleaned.match(/[^.!?]+[.!?]+|[^.!?]+$/g);
  if (!parts) return [cleaned];

  const sentences: string[] = [];
  for (const raw of parts) {
    const s = raw.trim();
    if (s === '') continue;
    // Attach orphan fragments (no terminal punctuation) to the previous sentence.
    const complete = /[.!?]$/.test(s);
    if (!complete && sentences.length > 0) {
      sentences[sentences.length - 1] = `${sentences[sentences.length - 1]!} ${s}`;
    } else {
      sentences.push(s);
    }
  }
  return sentences.length > 0 ? sentences : [cleaned];
}

/** Spoken channel: one short lead sentence. UI keeps the full answer. */
export function spokenLead(text: string, maxChars = 280): string {
  const sentences = splitSentences(text);
  if (sentences.length === 0) return '';
  const lead = sentences[0]!;
  return lead.length > maxChars ? `${lead.slice(0, maxChars - 1)}…` : lead;
}
