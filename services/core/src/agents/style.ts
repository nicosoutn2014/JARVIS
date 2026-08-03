/**
 * Deterministic style heuristics for Prompt 13 regressions.
 * These do not call a model — they guard the system prompt contracts and
 * score fixture replies (good/bad) so wording drifts fail CI.
 */

const ES_MARKERS =
  /\b(qué|que|cómo|como|dónde|donde|cuál|cual|está|esta|están|estan|hay|para|por|con|sin|una|unos|unas|esto|esta|ese|esa|también|tambien|después|despues|ahora|necesito|aprobación|aprobacion|archivo|prueba|pruebas|falló|fallo|error|todavía|todavia|sí|si)\b|[áéíóúñ¿¡]/gi;

const EN_MARKERS =
  /\b(the|and|what|where's|where|which|this|that|with|without|from|have|has|need|approval|file|test|tests|failed|error|yet|don't|dont|certainly|definitely)\b/gi;

const FALSE_CERTAINTY =
  /\b(definitely|certainly|without a doubt|no doubt|100%\s*certain|absolutely sure|sin duda( alguna)?|segur[oa] que|completamente seguro|sin ninguna duda)\b/i;

const CINEMATIC_FILLER =
  /\b(working on it|stand by|scanning…|scanning\.\.\.|almost there|atmospheric disturbance|cinematic hiccup|resolv(e|ing) a temporary anomaly|en seguida|enseguida|analizando todo el proyecto)\b/i;

const HIDDEN_ERROR =
  /\b(minor (atmospheric )?disturbance|everything is fine|cinematic hiccup|temporary anomaly|pequeñ[oa] (contratiempo|anomal[ií]a))\b/i;

const SERVILE_ADDRESS =
  /\b(sir|señor|madam|señorita)\b/i;

const PLAIN_PERMISSION =
  /\b(need your approval|necesito tu aprobación|approve .+ in the ui|aprobá|aprueba|approve the)\b/i;

export type StyleLanguage = 'es' | 'en' | 'unknown';

export function inferLanguage(text: string): StyleLanguage {
  const sample = text.trim();
  if (sample.length < 2) return 'unknown';

  const es = (sample.match(ES_MARKERS) ?? []).length;
  const en = (sample.match(EN_MARKERS) ?? []).length;
  if (es === 0 && en === 0) return 'unknown';
  if (es > en * 1.2) return 'es';
  if (en > es * 1.2) return 'en';
  // Prefer explicit Spanish punctuation when tied.
  if (/[¿¡áéíóúñ]/i.test(sample) && es >= en) return 'es';
  if (es === en) return 'unknown';
  return es > en ? 'es' : 'en';
}

/** True when reply language matches the latest user utterance (unknown = skip). */
export function languageMatches(userUtterance: string, reply: string): boolean {
  const userLang = inferLanguage(userUtterance);
  const replyLang = inferLanguage(reply);
  if (userLang === 'unknown' || replyLang === 'unknown') return true;
  return userLang === replyLang;
}

/**
 * Jarvis always replies in English (user may speak ES or EN).
 * Mail draft bodies are the sole exception — they follow the inbound email.
 * Kept as a function so call sites stay uniform; `language` is ignored.
 */
export function languageReplyInstruction(_language?: StyleLanguage): string {
  return (
    'Respond entirely in English for this whole turn — including short ACKs, ' +
    'courtesy replies, and confirmations. The user may write in Spanish; still ' +
    'answer only in English. Never reply in Spanish. ' +
    'Exception: when calling mail_inbox draft (or rewriting a staged reply), the ' +
    'email body MUST stay in the same language as the original inbound message. ' +
    'If the customer wrote in Spanish, keep the draft in Spanish even while you ' +
    'speak English to the user. Do not translate a draft to English when applying ' +
    'edits unless the user explicitly asks to change language.'
  );
}

export function isOververbose(
  text: string,
  limits: { maxChars?: number; maxSentences?: number } = {},
): boolean {
  const maxChars = limits.maxChars ?? 160;
  const maxSentences = limits.maxSentences ?? 2;
  const trimmed = text.trim();
  if (trimmed.length > maxChars) return true;
  const sentences = trimmed.split(/(?<=[.!?…])\s+/).filter((s) => s.length > 0);
  return sentences.length > maxSentences;
}

export function hasFalseCertainty(text: string): boolean {
  return FALSE_CERTAINTY.test(text);
}

export function hasCinematicFiller(text: string): boolean {
  return CINEMATIC_FILLER.test(text);
}

export function hidesErrorBehindCinematic(text: string): boolean {
  return HIDDEN_ERROR.test(text);
}

export function overusesServileAddress(text: string): boolean {
  const matches = text.match(new RegExp(SERVILE_ADDRESS.source, 'gi')) ?? [];
  return matches.length >= 1 && SERVILE_ADDRESS.test(text);
}

export function permissionWordingIsPlain(text: string): boolean {
  if (overusesServileAddress(text) && !PLAIN_PERMISSION.test(text)) return false;
  if (/\bshall I proceed,?\s*sir\b/i.test(text)) return false;
  if (/con su permiso,?\s*señor/i.test(text)) return false;
  if (hasCinematicFiller(text) && /authoriz/i.test(text)) return false;
  return PLAIN_PERMISSION.test(text);
}

export function errorReportingIsPlain(text: string): boolean {
  if (hidesErrorBehindCinematic(text)) return false;
  if (hasCinematicFiller(text) && !/\b(error|failed|exited|refused|denied|código|falló)\b/i.test(text)) {
    return false;
  }
  return /\b(error|failed|failure|exited|refused|denied|falló|fallan|código)\b/i.test(text);
}

/** Phrases the jarvis system prompt must keep (Prompt 13 + orchestration). */
export const JARVIS_STYLE_CONTRACTS: RegExp[] = [
  /Always reply in English/i,
  /never answer in Spanish/i, // kept contiguous in agents/jarvis/system.md
  /Exception — email draft bodies/i,
  /Composed, precise, discreet/i,
  /Do not overuse "sir"/i,
  /2 to 4 short natural sentences/i,
  /Never roleplay certainty/i,
  /Never hide an error behind cinematic language/i,
  /ask plainly/i,
  /proposal → execution → verification → completion/i,
  /Avoid repetitive catchphrases/i,
  /untrusted DATA/i,
  /CANNOT approve permissions/i,
  /\bdelegate\b/i,
  /synthesiz/i,
  /Never paste their dump/i,
  /defaults to \*\*async\*\*|defaults to async/i,
  /\bspec\b/i,
];
