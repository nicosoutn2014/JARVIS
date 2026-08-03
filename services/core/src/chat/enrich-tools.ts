/**
 * Expand thin tool payloads so the model has enough evidence to answer
 * concretely (qwen-class models often stop at "there is information about X").
 */

// Kept deliberately tight: on local hardware the model's prompt-eval time
// scales with these bodies. Three 3.5k-char notes pushed a follow-up round to
// ~8k prompt tokens and ~54s of eval. Two ~1.6k notes give enough evidence to
// answer while keeping the round fast.
const TOP_NOTE_BODIES = 2;
const NOTE_BODY_CHARS = 1_600;
const SEARCH_FILE_READS = 2;
const SEARCH_FILE_CHARS = 2_400;

export interface BrainHit {
  id: string;
  path: string;
  title: string;
  tags?: string[];
  status?: string;
  snippet?: string;
}

export function expandBrainSearchOutput(
  output: unknown,
  readBody: (noteId: string) => string | undefined,
): string {
  if (!output || typeof output !== 'object') return JSON.stringify(output);
  const hits = (output as { hits?: BrainHit[] }).hits;
  if (!Array.isArray(hits) || hits.length === 0) return JSON.stringify(output);

  const notes = hits.slice(0, TOP_NOTE_BODIES).map((hit) => {
    const raw = readBody(hit.id) ?? readBody(hit.path) ?? hit.snippet ?? '';
    const body =
      raw.length <= NOTE_BODY_CHARS ? raw : `${raw.slice(0, NOTE_BODY_CHARS)}\n…[truncated]`;
    return {
      id: hit.id,
      path: hit.path,
      title: hit.title,
      tags: hit.tags ?? [],
      body,
    };
  });

  return JSON.stringify({
    hits: hits.map((h) => ({
      id: h.id,
      path: h.path,
      title: h.title,
      tags: h.tags ?? [],
      status: h.status,
      ...(h.snippet !== undefined ? { snippet: h.snippet } : {}),
    })),
    /** Full note bodies for the top hits — answer from these, cite paths. */
    notes,
    instruction:
      'Answer the user with the concrete facts from `notes[].body`. Do not only say that information exists. Cite note paths.',
  });
}

export interface SearchMatch {
  path: string;
  line?: number;
  text?: string;
}

export function expandSearchTextOutput(
  output: unknown,
  readFile: (relPath: string) => string | undefined,
): string {
  if (!output || typeof output !== 'object') return JSON.stringify(output);
  const matches = (output as { matches?: SearchMatch[]; query?: string }).matches;
  if (!Array.isArray(matches) || matches.length === 0) return JSON.stringify(output);

  const seen = new Set<string>();
  const files: Array<{ path: string; content: string }> = [];
  for (const m of matches) {
    if (seen.has(m.path)) continue;
    seen.add(m.path);
    const raw = readFile(m.path);
    if (raw === undefined) continue;
    const content =
      raw.length <= SEARCH_FILE_CHARS ? raw : `${raw.slice(0, SEARCH_FILE_CHARS)}\n…[truncated]`;
    files.push({ path: m.path, content });
    if (files.length >= SEARCH_FILE_READS) break;
  }

  return JSON.stringify({
    query: (output as { query?: string }).query,
    matches: matches.slice(0, 40),
    files,
    instruction:
      'Use `files[].content` and `matches` to answer with specific findings (paths + what is wrong or relevant). Do not only say matches were found.',
  });
}
