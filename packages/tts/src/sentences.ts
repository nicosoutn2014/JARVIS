/**
 * Split spoken text into sentence-sized chunks for TTS providers.
 *
 * ADR 0006 (Kokoro) and Fish Audio both benefit from one request per sentence:
 * earlier audio plays while later sentences synthesize, and long replies stay
 * under provider comfort limits (~2.5k chars/request for Fish sync).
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

/** Soft cap per TTS request — Fish recommends async above ~2500; we stay under via sentences. */
export const MAX_TTS_CHUNK_CHARS = 2_000;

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
   * @deprecated Ignored — voice always speaks the full sanitized answer.
   * Kept so call sites that still pass it do not break.
   */
  maxDumpSentences?: number;
}

/** Drop dump sections the model adds for the UI only (after a spoken answer). */
function stripWrittenSections(text: string): string {
  return text
    .replace(
      /(?:\*\*)?(?:Written\s*details|Detalle\s*escrito|Details|Stack for)(?:\*\*)?\s*:?[\s\S]*$/i,
      ' ',
    )
    .trim();
}

/** Orchestration meta the user should not hear ("discovery got cut off…"). */
function isMetaSentence(sentence: string): boolean {
  return /\b(discovery|coding|architecture|stats|documentation)\s+agent\b|\bspecialist(s)?\b|\bdelegat|\bcame back empty\b|\bmid-investigation\b|\bpull the facts\b/i.test(
    sentence,
  );
}

/**
 * Split an oversized sentence on commas / semicolons / dashes so each TTS
 * request stays under {@link MAX_TTS_CHUNK_CHARS}. Order is preserved.
 */
export function splitOversizedSentence(sentence: string, maxChars = MAX_TTS_CHUNK_CHARS): string[] {
  const s = sentence.trim();
  if (s.length <= maxChars) return s === '' ? [] : [s];

  const parts: string[] = [];
  let rest = s;
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    const breakAt = Math.max(
      window.lastIndexOf('; '),
      window.lastIndexOf(', '),
      window.lastIndexOf(' — '),
      window.lastIndexOf(' - '),
      window.lastIndexOf(' '),
    );
    const cut = breakAt > maxChars * 0.4 ? breakAt + 1 : maxChars;
    const chunk = rest.slice(0, cut).trim();
    if (chunk !== '') parts.push(chunk);
    rest = rest.slice(cut).trim();
  }
  if (rest !== '') parts.push(rest);
  return parts;
}

/**
 * Prepare model output for the voice channel.
 *
 * Speaks the **full** sanitized answer (all substance sentences). Length is
 * not truncated — long replies are chunked later by {@link splitSentences} /
 * {@link speakRedactedBySentence} for the provider. UI-only "Written details"
 * tails and orchestration meta lines are dropped.
 */
export function textForSpeech(text: string, _limits: TextForSpeechLimits = {}): string {
  const stripped = stripWrittenSections(text);
  const clean = sanitizeForSpeech(stripped);
  if (clean === '') return '';

  let sentences = splitSentences(clean);
  const substance = sentences.filter((s) => !isMetaSentence(s));
  if (substance.length > 0) sentences = substance;

  // Expand rare ultra-long sentences so each TTS request stays bounded.
  const chunks = sentences.flatMap((s) => splitOversizedSentence(s));
  return chunks.join(' ');
}
