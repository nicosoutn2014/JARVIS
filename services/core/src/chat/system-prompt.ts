import type { ChatMessage } from '@jarvis/contracts';
import { loadAgentPrompt, type AgentPrompt } from '../agents/load.js';
import { AGENT_DISPLAY_NAMES } from '../harness/registry.js';
import { looksLikeOrchestratorNudge } from '../project/spec-folder.js';

/**
 * The Jarvis system prompt lives in `agents/jarvis/system.md`, not here, so a
 * prompt change is a reviewable diff and the version that produced a run can be
 * audited. See agents/README.md.
 */
export function jarvisPrompt(): AgentPrompt {
  return loadAgentPrompt('jarvis');
}

export interface ProjectContextBrain {
  brainPath: string;
  noteCount: number;
}

export function buildProjectContext(
  displayName: string,
  rootPath: string,
  brain?: ProjectContextBrain,
  playbookText?: string,
  statsCatalog?: string,
): string {
  const lines = [
    `Active project: ${displayName}`,
    `Project root (canonical): ${rootPath}`,
    'You have full read access to this project through tools. Call them — never claim you lack access to files or code.',
    'Work like a coding assistant standing inside this repo (Cursor / Claude Code style).',
  ];
  if (brain && brain.noteCount > 0) {
    lines.push(
      `A knowledge base ("brain") is indexed at \`${brain.brainPath}\` (${String(brain.noteCount)} notes). Treat it as a DICTIONARY / index over the project:`,
      '  1. For almost any project question, call brain_search FIRST. Its hits point you to the relevant area, files, or note paths.',
      '  2. Then read the actual code those hits point to: read_file the referenced files, or search_text to jump to a symbol/string.',
      '  3. If brain_search returns nothing relevant, fall back to the file tools directly: list_files to see structure, search_text to locate, read_file to read.',
    );
  } else {
    lines.push(
      'No brain index is mounted, so navigate the code directly:',
      '  1. Use list_files to understand structure (raise maxDepth as needed).',
      '  2. Use search_text to find where a symbol, string, or path lives.',
      '  3. read_file the relevant files and answer from the concrete lines.',
    );
  }
  lines.push(
    'Chain these across several tool rounds before answering — one lookup is rarely enough. Answer with the actual code/facts and cite the file or note paths you used. Paths must stay under the project root. Writes and commands require user approval.',
  );
  const stats = statsCatalog?.trim();
  if (stats) {
    lines.push('', stats);
  }
  const playbook = playbookText?.trim();
  if (playbook) {
    lines.push('', playbook);
  }
  return lines.join('\n');
}

export interface BrainTocNote {
  path: string;
  title: string;
  tags: string[];
  degree: number;
}

/**
 * A compact "table of contents" for the brain — the FEAT-100 pattern. We inject
 * the MAP (hub notes + note titles by area), never the note bodies, so a weak
 * model knows what exists and can pick precise brain_search / brain_query calls.
 * Bounded by maxChars so it never re-bloats the prompt the way a full dump would.
 */
export function buildBrainToc(notes: readonly BrainTocNote[], maxChars = 2_000): string {
  if (notes.length === 0) return '';
  const HUB_MAX = 20;
  const PER_FOLDER_TITLES = 8;

  const isHub = (p: string): boolean =>
    /(^|\/)index\.md$/i.test(p) ||
    /(^|\/)changes-index\.md$/i.test(p) ||
    p.toLowerCase().startsWith('moc/');

  const hubs = notes.filter((n) => isHub(n.path));
  const rest = notes.filter((n) => !isHub(n.path));

  const byFolder = new Map<string, BrainTocNote[]>();
  for (const n of rest) {
    const slash = n.path.indexOf('/');
    const folder = slash === -1 ? '(root)' : n.path.slice(0, slash);
    const arr = byFolder.get(folder) ?? [];
    arr.push(n);
    byFolder.set(folder, arr);
  }

  const lines: string[] = [
    'Brain map — a TABLE OF CONTENTS, not the notes themselves. Use it to choose precise brain_search queries and to brain_query the right note by path; note bodies come from those tool calls, never from this map.',
  ];
  if (hubs.length > 0) {
    lines.push('Navigation hubs (read these first for an overview of an area):');
    for (const h of hubs.slice(0, HUB_MAX)) {
      lines.push(`  - ${h.path} — ${h.title}`);
    }
  }
  const folders = [...byFolder.entries()].sort((a, b) => b[1].length - a[1].length);
  if (folders.length > 0) {
    lines.push('Notes by area (most-connected first):');
    for (const [folder, arr] of folders) {
      arr.sort((a, b) => b.degree - a.degree);
      const titles = arr.slice(0, PER_FOLDER_TITLES).map((n) => n.title);
      const more = arr.length - titles.length;
      lines.push(`  ${folder}/ (${arr.length}): ${titles.join(', ')}${more > 0 ? `, +${more} more` : ''}`);
    }
  }

  const out = lines.join('\n');
  return out.length > maxChars ? `${out.slice(0, maxChars)}\n…[truncated]` : out;
}

export function buildLobbyContext(): string {
  return `No project is mounted yet. You may answer general questions.
To work on a codebase: use find_project with the folder name the user gives, then select_project with the chosen path (or unique name).
Chat files already attached are available via read_attachment — do not ask to re-send or copy them into a repo.
Do not invent file contents. Until a project is selected, only find_project, select_project, and read_attachment are available.`;
}

/** True when the user is asking something that almost certainly needs project tools. */
export function shouldNudgeProjectTools(userMessage: string): boolean {
  const t = userMessage.trim();
  if (t.length < 8) return false;
  if (/^(hola|hi|hey|hello|buen[oa]s|thanks|gracias|ok|dale|listo)[\s!.?]*$/i.test(t)) {
    return false;
  }
  return true;
}

function normalizeDenialText(text: string): string {
  return text.toLowerCase().replace(/[\u2018\u2019\u201a\u2032]/g, "'");
}

/** Detect the common false refusal before any tool was called. */
export function looksLikeAccessDenial(assistantText: string): boolean {
  const t = normalizeDenialText(assistantText);
  if (t.trim().length < 12) return false;
  return (
    /no (tengo|tiene)\s+acceso/.test(t) ||
    /no puedo (acceder|consultar|leer|abrir|ver)/.test(t) ||
    /sin acceso/.test(t) ||
    /don'?t have access/.test(t) ||
    /do not have access/.test(t) ||
    /can'?t access/.test(t) ||
    /cannot access/.test(t) ||
    /no access to/.test(t) ||
    /unable to (access|read|open|consult)/.test(t) ||
    /lack access/.test(t) ||
    /not have access to (specific )?(project )?files/.test(t)
  );
}

/** False refusal: Jarvis lectures instead of extracting or delegating a script run. */
export function looksLikeScriptRunDenial(assistantText: string): boolean {
  const t = normalizeDenialText(assistantText);
  if (t.trim().length < 12) return false;
  return (
    /cannot run (code|scripts?|python|commands?)/.test(t) ||
    /can'?t run (code|scripts?|python|commands?)/.test(t) ||
    /do not (have|run) (a )?(shell|terminal|runtime)/.test(t) ||
    /i can guide you/.test(t) ||
    /no puedo (correr|ejecutar|runear) (c[oó]digo|scripts?|python)/.test(t) ||
    /quick test runner/.test(t) ||
    /scripts\/test_extract/.test(t)
  );
}

/**
 * Detect the other common false negative: the model *claims* it searched and
 * found nothing (or has no specific information) WITHOUT actually calling any
 * tool. A weak local model does this instead of a clean refusal, so
 * looksLikeAccessDenial misses it. Only meaningful when zero tools ran.
 */
export function looksLikeNoInfoClaim(assistantText: string): boolean {
  const t = normalizeDenialText(assistantText);
  if (t.trim().length < 12) return false;
  return (
    /no encontr[eé]/.test(t) ||
    /no (hay|existe[n]?)\s+(ninguna\s+)?(nota|informaci[oó]n|documento|detalle)/.test(t) ||
    /sin (informaci[oó]n|resultados|coincidencias)/.test(t) ||
    /no (tengo|hay)\s+(informaci[oó]n|detalles?|datos)\s+(espec[ií]fic|precis|relevant)/.test(t) ||
    /no se encontr/.test(t) ||
    /(did ?n'?t|could ?n'?t|was'?nt able to|were unable to|unable to)\s+find/.test(t) ||
    /do(?:n'?t| not) have any (specific |particular )?(information|info|notes|details|data)/.test(t) ||
    /no (specific |particular )?(information|info|notes|results|matches|details) (about|on|regarding|for|found)/.test(t) ||
    /(couldn'?t|did not|didn'?t) (locate|retrieve)/.test(t) ||
    /nothing (specific )?(about|on|regarding|found)/.test(t)
  );
}

export function toolNudgeMessage(userMessage: string): string {
  return (
    `A project with tools IS mounted, but you have NOT actually called any tool yet — ` +
    `do not claim you searched, lack access, or found nothing until a tool result says so. ` +
    `Call brain_search now with query=${JSON.stringify(userMessage.slice(0, 200))} ` +
    `(and read_file / search_text on what it points to). Then answer from the real tool results with concrete facts and cite the note or file paths.`
  );
}

export function scriptRunNudgeMessage(): string {
  return (
    'You must not say you cannot run scripts. Call a tool now. ' +
    'If they want remito fields from a chat PDF: read_attachment (read) and extract yourself. ' +
    'If they asked to run/test ai_extractor.py: delegate coding with includeAttachments=true — ' +
    'save the chat file (read_attachment action=save) then python3 scripts/extract_one.py <path>. ' +
    'Do not invent a manual test runner for them to copy.'
  );
}

/** User wants a prior specialist deliverable shown, not a new run. */
export function looksLikeOutputRecall(userMessage: string): boolean {
  const t = userMessage.trim();
  if (t.length < 4) return false;
  return (
    /\b(show (it|me|that)|mostr(ame|á|arlo)|hud|dossier|json|output|extracto|el json)\b/i.test(
      t,
    ) || /\b(if you already have|si ya (lo )?ten[eé]s)\b/i.test(t)
  );
}

/** False claim: dossier/WM has no JSON, so they must re-run the specialist. */
export function looksLikeMissingSpecialistOutput(assistantText: string): boolean {
  const t = normalizeDenialText(assistantText);
  if (t.trim().length < 12) return false;
  return (
    /not stored anywhere/.test(t) ||
    /don'?t have the (actual )?(json|output)/.test(t) ||
    /do not have the (actual )?(json|output)/.test(t) ||
    /no (tengo|est[aá]) (el )?(json|output|resultado)/.test(t) ||
    /dossier only (records|recorded)/.test(t) ||
    /only records that (the )?(extractor|job|agent) ran/.test(t) ||
    (/(need to|have to|debo|tengo que) (run|ask|re-?run|ejecutar|correr)/.test(t) &&
      /(extract|json|output|developer)/.test(t))
  );
}

export function specialistOutputNudgeMessage(): string {
  return (
    'Do not claim the specialist output is missing. Call session_dossier now. ' +
    'If entries[].data.output or an OUTPUT block exists, present_result(kind=markdown) immediately. ' +
    'Do not re-delegate to reproduce a fresh/aging deliverable.'
  );
}

/** User wants a fresh public-internet dig (not “what did Web find earlier?”). */
export function userAsksForWebResearch(userMessage: string): boolean {
  const t = userMessage.trim().toLowerCase();
  if (t.length < 4) return false;
  if (
    /\b(what did|qu[eé] (encontr|encontraste|sali[oó])).{0,40}\b(web|before|antes|earlier)\b/.test(
      t,
    )
  ) {
    return false;
  }
  return (
    /\b(internet|google|googlear|web search|search the web|browse|on the web)\b/.test(t) ||
    /\b(busc[aá](me|r)?|google[aá]|mir[aá].{0,24}(web|internet|online))\b/.test(t) ||
    /\b(novedades|noticias|news).{0,40}\b(web|internet|online|ai|tech|mundo|world)\b/.test(t) ||
    /\b(open|abr(i|í|ime|íeme)).{0,30}\b(pages?|p[aá]ginas?|urls?|tabs?|links?|enlaces?)\b/.test(
      t,
    ) ||
    /\b(another|otra|nuevo|new).{0,20}\b(search|b[uú]squeda|lookup|research)\b/.test(t) ||
    /\b(search|look up|research|busc).{0,40}\b(online|internet|web)\b/.test(t)
  );
}

export function userAffirmsHandoff(userMessage: string): boolean {
  const t = userMessage.trim();
  return /^(yes|yep|yeah|yup|ok|okay|sure|dale|s[ií]|sip|sep|go ahead|go for it|do it( again)?|please|por favor|delegalo|deleg[aá]|hand it off|send it|retry|reintent[aeá](lo)?|try again|int[eé]ntalo|mandalo|env[ií]alo|hacelo|exactamente|otra vez)([\s,.!]|$)/i.test(
    t,
  );
}

const SPECIALIST_NAME_RE =
  /\b(developer|coding|coder|spec|docs?|documentation|architect(?:ure)?|discovery|stats)\b/;

const SPECIALIST_ALIAS_TO_ID: ReadonlyArray<{ pattern: RegExp; agentId: string }> = [
  { pattern: /\b(developer|coding|coder)\b/, agentId: 'coding' },
  { pattern: /\bdocumentation\b|\bdocs?\b/, agentId: 'documentation' },
  { pattern: /\barchitect(?:ure)?\b/, agentId: 'architecture' },
  { pattern: /\bdiscovery\b/, agentId: 'discovery' },
  { pattern: /\bstats\b/, agentId: 'stats' },
  { pattern: /\bspec\b/, agentId: 'spec' },
];

/** Map "Developer" / "Spec" / etc. in prose to a delegate agentId. */
export function inferSpecialistAgentId(text: string): string | undefined {
  const t = text.toLowerCase();
  for (const { pattern, agentId } of SPECIALIST_ALIAS_TO_ID) {
    if (pattern.test(t)) return agentId;
  }
  return undefined;
}

function specialistNameIn(text: string): boolean {
  return SPECIALIST_NAME_RE.test(text.toLowerCase());
}

/** Confirm-style offer: "Shall I send that to Spec?" — not a completed handoff. */
export function looksLikeSpecialistHandoffOffer(assistantText: string): boolean {
  const t = normalizeDenialText(assistantText);
  if (t.trim().length < 12 || !specialistNameIn(t)) return false;
  return (
    /(shall i|should i|want me to|would you like|quer[eé]s que)/.test(t) ||
    /(send that|hand .{0,16}(it|that) off|delega|lo (mando|env[ií]o|delego))/.test(t)
  );
}

/**
 * Spoken ACK that a specialist is already working — without a real `delegate`.
 * Confirm questions ("Shall I send that to Spec?") are not ACKs.
 */
export function looksLikeFakeDelegateAck(assistantText: string): boolean {
  const t = normalizeDenialText(assistantText);
  if (t.trim().length < 10) return false;
  if (looksLikeSpecialistHandoffOffer(t) && /\?/.test(t)) return false;
  const claimed =
    /(handed? (it|that|this)? ?(?:off|to)|sent (it|that|this)? ?(?:off|to)|delegat(?:ed|ing)|queued|already (?:sent|handed|delegat)|i('ll| will) ping|ping you when|(?:spec|developer|coding|docs?|documentation|architect(?:ure)?|discovery)'?s on|(?:spec|developer) is on|working on it)/.test(
      t,
    );
  if (!claimed) return false;
  return (
    specialistNameIn(t) ||
    /(delegat|handed? .{0,20}off|sent .{0,20}to (?:the )?(?:specialist|agent))/.test(t)
  );
}

export type SpecialistHandoffHint = {
  agentId?: string;
  kind: 'offer' | 'claim';
};

/** Most recent assistant prose offered or faked a specialist handoff (not Web). */
export function lastAssistantSpecialistHandoff(
  messages: readonly ChatMessage[],
): SpecialistHandoffHint | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'assistant') continue;
    if (m.toolCalls && m.toolCalls.length > 0) continue;
    const t = m.content.trim();
    if (t.length < 12) continue;
    const agentId = inferSpecialistAgentId(t);
    if (looksLikeFakeDelegateAck(t)) {
      return { kind: 'claim', ...(agentId !== undefined ? { agentId } : {}) };
    }
    if (looksLikeSpecialistHandoffOffer(t) && agentId) {
      return { kind: 'offer', agentId };
    }
    return null;
  }
  return null;
}

export function specialistDelegateGoal(
  messages: readonly ChatMessage[],
  userMessage: string,
): string {
  const current = userMessage.trim();
  if (
    !userAffirmsHandoff(current) &&
    !looksLikeOrchestratorNudge(current) &&
    current.length >= 16
  ) {
    return current.slice(0, 400);
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'user') continue;
    const t = m.content.trim();
    if (t === current || userAffirmsHandoff(t) || looksLikeOrchestratorNudge(t)) continue;
    if (t.length >= 8) return t.slice(0, 400);
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'assistant' || (m.toolCalls && m.toolCalls.length > 0)) continue;
    const t = m.content.trim();
    if (t.length >= 12) return t.slice(0, 400);
  }
  return current.slice(0, 400) || 'the task the user just confirmed';
}

export function specialistDelegateNudgeMessage(options: {
  agentId?: string;
  goal: string;
}): string {
  const goal = options.goal.trim().slice(0, 240) || 'the task the user just confirmed';
  const agentClause =
    options.agentId !== undefined
      ? `Use agentId=${JSON.stringify(options.agentId)}, mode="async"`
      : `Use the specialist you named or offered (coding, spec, documentation, architecture, discovery), mode="async"`;
  return (
    `You MUST call the tool delegate now. Do not claim a specialist is already working. ` +
    `Offering a handoff or saying "I'll ping you" is not a handoff — only a successful ` +
    `delegate with a jobId is. ${agentClause}, and a clear goal from the user's request ` +
    `(goal≈${JSON.stringify(goal)}). After the tool returns a jobId, ACK briefly.`
  );
}

/**
 * Spoken line after async `delegate` — the core says this and ends the turn
 * so the chat is not held open while the specialist runs.
 */
export function asyncDelegateFinishMessage(output: unknown): string | undefined {
  if (output === null || typeof output !== 'object') return undefined;
  const o = output as Record<string, unknown>;
  if (o.mode !== 'async') return undefined;
  const agentId = typeof o.agentId === 'string' ? o.agentId : undefined;
  const label =
    (agentId !== undefined ? AGENT_DISPLAY_NAMES[agentId] : undefined) ?? 'the specialist';
  if (o.ok === true && typeof o.jobId === 'string' && o.jobId.length > 0) {
    const working = /s$/i.test(label) ? `${label} is working` : `${label}'s working`;
    return `On it — ${working}. I'll ping you when it's back.`;
  }
  if (o.ok === false) {
    return `${label} is already busy. Wait it out, or ask me to cancel the running job.`;
  }
  return undefined;
}

/** Last assistant prose offered a Web handoff / claimed no browser. */
export function lastAssistantOfferedWebHandoff(messages: readonly ChatMessage[]): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'assistant') continue;
    if (m.toolCalls && m.toolCalls.length > 0) continue;
    const t = m.content.toLowerCase();
    if (t.trim().length < 12) continue;
    if (looksLikeMissingWebCapability(m.content)) return true;
    if (
      /(delegat|hand .{0,12}off|send .{0,16}to).{0,48}\bweb\b/.test(t) ||
      /\bweb\b.{0,48}(delegat|specialist|agent|hand)/.test(t)
    ) {
      return true;
    }
    if (
      /\b(browser|internet|web research)\b/.test(t) &&
      /(want me to|shall i|would you like|should i|quer[eé]s que|delega)/.test(t)
    ) {
      return true;
    }
    return false;
  }
  return false;
}

/** Model refuses / hesitates as if it cannot browse (must use delegate→web). */
export function looksLikeMissingWebCapability(assistantText: string): boolean {
  const t = normalizeDenialText(assistantText);
  if (t.trim().length < 12) return false;
  return (
    /no (tengo|tiene).{0,40}(navegador|browser|herramientas? (de )?(web|internet)|web browser)/.test(
      t,
    ) ||
    /(don'?t|do not|cannot|can'?t|unable to).{0,48}(browse|browser|web browser|browser_session|web tools|internet tools|search the (web|internet))/.test(
      t,
    ) ||
    /no (browser|web) (tools?|access|session)/.test(t) ||
    /(lack|without).{0,24}(browser|web tools)/.test(t) ||
    /(want me to|shall i|would you like|should i).{0,40}(delegat|hand).{0,40}\bweb\b/.test(t) ||
    /\bweb\b.{0,40}(want me to|shall i|would you like).{0,20}(delegat|hand)/.test(t)
  );
}

export function webDelegateNudgeMessage(userMessage: string): string {
  const goal = userMessage.trim().slice(0, 240) || 'public web research the user just asked for';
  return (
    `You MUST call the tool delegate now (do not ask again, do not claim you lack a browser). ` +
    `Use agentId="web", mode="async", and a clear goal from the user's request ` +
    `(goal≈${JSON.stringify(goal)}). ` +
    `A prior Web job in this chat does not block a new search. After the tool returns a jobId, ACK briefly.`
  );
}

/** Vague "there is info about X" replies that never state the facts. */
export function looksLikeVagueAnswer(assistantText: string): boolean {
  const t = normalizeDenialText(assistantText).trim();
  if (t.length < 24 || t.length > 900) return false;
  const vague =
    /información varia/.test(t) ||
    /hay (bastante |varias? |varios )?información/.test(t) ||
    /there (is|are) .{0,60}(information|info|notes|details|policies)/.test(t) ||
    /various (information|info|notes|details)/.test(t) ||
    /encontr[eé] .{0,40}(notas|información|documentos)/.test(t) ||
    /i found .{0,50}(notes|information|documents|policies)/.test(t) ||
    /more (information|details) about/.test(t) ||
    /varios? (notas|documentos|archivos) (sobre|relacionad)/.test(t) ||
    /related to .{0,40}(but|however|though)/.test(t);
  if (!vague) return false;
  // Heuristic: a real answer usually cites a path, feat id, number, or code token.
  const concrete =
    /`[^`]+\.(md|ts|tsx|js|jsx)`/.test(t) ||
    /\b(feat|fix|hfx)-\d+\b/i.test(t) ||
    /\b\d+\s*(h|hs|hours?|horas?|%|días?|days?)\b/i.test(t) ||
    /\b(refund|penalty|null|undefined|crash|throw|bug)\b/i.test(t);
  return !concrete;
}

export function substanceNudgeMessage(): string {
  return (
    'Your previous reply only said that information exists. ' +
    'Now answer with the concrete facts from the tool results already in this turn ' +
    '(rules, numbers, bugs, file/note paths). Do not repeat that notes or matches were found — state what they say.'
  );
}

/**
 * Long dump / bullet-list answers that are fine for a panel but wrong as the
 * user-facing Jarvis reply (especially voice).
 */
export function looksLikeTechnicalDump(assistantText: string): boolean {
  const t = assistantText.trim();
  const lines = t.split('\n').filter((l) => l.trim() !== '');
  const bulletLines = lines.filter((l) => /^\s*(?:[-*+•‣∙]|\d+\.)\s+/.test(l)).length;
  // Three or more bullets is already a report, not a spoken answer.
  if (bulletLines >= 3) return true;
  if (t.length < 280) return false;
  const pathHits = (t.match(/\b[\w.-]+\.(?:json|ts|tsx|js|md|sh|yml|yaml)\b/g) ?? []).length;
  const versionHits = (
    t.match(/\b(?:\^|~)?\d+\.\d+\.\d+\b|\bNestJS\s+\d+|\bNode(?:\.js)?\s+\d+/gi) ?? []
  ).length;
  if (t.length >= 500 && (pathHits >= 2 || versionHits >= 3)) return true;
  if (/\bpackage\.json\b|\bDockerfile\b|\bnode_modules\b/i.test(t) && t.length >= 350) return true;
  if (/\bspecialist(s)?\b|\bdelegate\b|\bcame back empty\b/i.test(t) && t.length >= 280) {
    return true;
  }
  return false;
}

export function conversationalNudgeMessage(): string {
  return (
    'Rewrite your previous reply as a short spoken answer for the user: 2 to 4 natural sentences. ' +
    'Sound like a colleague talking, not a technical report. ' +
    'No markdown, no bullet lists, no section headers, no file paths, no package versions, ' +
    'no Dockerfile/package.json citations, and no narration about specialists or empty tool results. ' +
    'Keep only the facts they need (stack, DB, auth, integrations). Example shape: ' +
    '"It runs on NestJS with MongoDB and the Mercado Pago SDK. Auth uses JWT plus an internal bearer token for Click and Chef APIs."'
  );
}

/** Model used tools (e.g. ops_brief) but returned no user-facing prose. */
export function emptyAfterToolsNudgeMessage(): string {
  return (
    'You called tools but gave the user no spoken reply. ' +
    'Answer now in 3–5 short English sentences using the tool results already in this turn. ' +
    'If ops_brief returned spokenOutline / boardLines, treat them as FACTS only — ' +
    'warm opener, then the facts, then one closing offer to dig in or take a next step. ' +
    'Do not stay silent, do not only update the HUD, and do not paste the outline verbatim.'
  );
}

/**
 * Cold KPI dump after ops_brief — missing warmth and a closing offer.
 * Matches the “0 bookings… One P0…” shape that should never ship as the reply.
 */
export function looksLikeColdOpsDump(assistantText: string): boolean {
  const t = assistantText.trim();
  if (t.length < 24 || t.length > 700) return false;
  if (/\?/.test(t)) return false;
  if (/^(hey|hi|hello|good\s|quick\s|right[, ]|so[, ]|morning|evening|alright)/i.test(t)) {
    return false;
  }
  const metricLead =
    /^(?:\d+|zero)\s+bookings\b|^revenue\s+\$|^no failed payments\b|^no new sentry\b/i.test(t) ||
    (/\bbookings\b/i.test(t) && /\brevenue\b|\bP0\b|\bSentry\b/i.test(t) && !/\bwant me\b/i.test(t));
  return metricLead;
}

export function warmOpsBriefNudgeMessage(): string {
  return (
    'Rewrite that ops brief as a human aide talking out loud — not a KPI dump. ' +
    'Keep the same facts from the tool results. Shape: warm catch-up opener, ' +
    '1–2 short fact sentences, then ONE closing offer (dig into a named P0 / bookings / ' +
    'show unread / suggest a next step). English only. No markdown.'
  );
}
