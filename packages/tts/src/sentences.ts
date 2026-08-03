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

  // Mask dotted tokens (server.ts, v1.2.3, e.g.) so `.` inside them is not a
  // sentence boundary — otherwise "see server.ts next" becomes two sentences.
  const saved: string[] = [];
  const masked = cleaned.replace(/\b[\w+-]+(?:\.[\w+-]+)+\b/g, (m) => {
    const id = saved.length;
    saved.push(m);
    return `⟦${id}⟧`;
  });
  const restore = (s: string): string =>
    s.replace(/⟦(\d+)⟧/g, (_m, n: string) => saved[Number(n)] ?? '');

  // Do not put U+2026 next to `?` inside a character class — JS treats `?…` as a range.
  const parts = masked.match(/[^.!?]+[.!?]+|[^.!?]+$/g);
  if (!parts) return [cleaned];

  const sentences: string[] = [];
  for (const raw of parts) {
    const s = restore(raw.trim());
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

const PATH_LIKE = /\b(?:\.\/|[\w.-]+\/)+[\w.-]+\b/g;
const COMMIT_LIKE = /\b[0-9a-f]{7,40}\b/gi;
const INLINE_CODE = /`([^`]+)`/g;

function basenameToken(token: string): string {
  const trimmed = token.trim();
  if (trimmed === '') return '';
  if (/[/\\]/.test(trimmed)) {
    const base = trimmed.split(/[/\\]/).pop() ?? trimmed;
    return base.trim();
  }
  return trimmed;
}

/**
 * Soften technical tokens so TTS does not spell slashes, SHAs, or markdown.
 * Keeps the human meaning (file basenames) without reading the full path.
 */
export function sanitizeForSpeech(text: string): string {
  let t = text;
  t = t.replace(/```[\s\S]*?```/g, ' ');
  t = t.replace(INLINE_CODE, (_m, inner: string) => basenameToken(inner));
  t = t.replace(PATH_LIKE, (m) => basenameToken(m));
  t = t.replace(COMMIT_LIKE, ' ');
  t = t.replace(/^#{1,6}\s+/gm, '');
  t = t.replace(/^\s*[-*+•‣∙]\s+/gm, '');
  t = t.replace(/^\s*\d+\.\s+/gm, '');
  t = t.replace(/\*\*([^*]+)\*\*/g, '$1');
  t = t.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '$1');
  t = t.replace(/_{1,2}([^_]+)_{1,2}/g, '$1');
  t = t.replace(/\s+/g, ' ').trim();
  t = t.replace(/\s+([.,;:!?])/g, '$1');
  t = t.replace(/([.,;:])\1+/g, '$1');
  return t.trim();
}

export interface TextForSpeechLimits {
  /**
   * Only used when the reply is a technical dump. Conversational replies are
   * spoken in full — there is no low char ceiling on normal answers.
   */
  maxDumpSentences?: number;
}

/** Prefer an explicit spoken-lead line when the model labels one. */
function extractExplicitSpokenLead(text: string): string | undefined {
  // Models often emit `**Spoken lead:** …` — allow optional bold markers on either side of the colon.
  const labeled = text.match(
    /\*{0,2}\s*(?:Spoken\s*lead|Respuesta\s*hablada|Para\s*voz|Spoken)\s*:?\s*\*{0,2}\s*(.+?)(?:\n|$)/i,
  );
  const line = labeled?.[1]?.replace(/^\*+\s*/, '').replace(/\s*\*+$/, '').trim();
  return line && line.length > 0 ? line : undefined;
}

/** Drop dump sections / bullet lists the model adds for the UI only. */
function stripWrittenSections(text: string): string {
  let t = text.replace(
    /(?:\*\*)?(?:Written\s*details|Detalle\s*escrito|Details|Stack for)(?:\*\*)?\s*:?[\s\S]*$/i,
    ' ',
  );
  // Cut at the first bullet/list block (UI detail).
  t = t.replace(/\n\s*(?:[-*+•‣∙]|\d+\.)\s+[\s\S]*$/, ' ');
  return t.trim();
}

/** Orchestration meta the user should not hear ("discovery got cut off…"). */
function isMetaSentence(sentence: string): boolean {
  return /\b(discovery|coding|architecture|stats|documentation)\s+agent\b|\bspecialist(s)?\b|\bdelegat|\bcame back empty\b|\bmid-investigation\b|\bpull the facts\b/i.test(
    sentence,
  );
}

/** True when the raw reply still looks like a report, not spoken prose. */
function looksLikeDump(text: string): boolean {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  const bullets = lines.filter((l) => /^\s*(?:[-*+•‣∙]|\d+\.)\s+/.test(l)).length;
  if (bullets >= 3) return true;
  if (text.length >= 900) return true;
  if (/\bpackage\.json\b|\bDockerfile\b/i.test(text) && text.length >= 500) return true;
  return false;
}

/**
 * Prepare model output for the voice channel.
 *
 * Conversational replies (the normal case after Jarvis synthesizes) are spoken
 * in full after sanitize — no 320-char ceiling, no "stop after two periods".
 * Only obvious technical dumps are shortened to the first few substance sentences.
 */
export function textForSpeech(text: string, limits: TextForSpeechLimits = {}): string {
  const maxDumpSentences = limits.maxDumpSentences ?? 4;

  const explicit = extractExplicitSpokenLead(text);
  if (explicit) {
    return sanitizeForSpeech(explicit);
  }

  const stripped = stripWrittenSections(text);
  const clean = sanitizeForSpeech(stripped);
  if (clean === '') return '';

  let sentences = splitSentences(clean);
  const substance = sentences.filter((s) => !isMetaSentence(s));
  if (substance.length > 0) sentences = substance;

  // Normal conversational answer: speak every substance sentence.
  if (!looksLikeDump(text) && !looksLikeDump(stripped)) {
    return sentences.join(' ');
  }

  // Dump fallback: a few complete sentences only — never mid-word slice.
  return sentences.slice(0, maxDumpSentences).join(' ');
}
