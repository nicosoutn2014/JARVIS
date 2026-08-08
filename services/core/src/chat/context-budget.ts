import type { ChatMessage, ModelProfile } from '@jarvis/contracts';
import { compactFinding, FOLDED_MARKER } from './tool-checkpoint.js';

export { FOLDED_MARKER };

/** Tool rounds kept verbatim; older ones are folded into one summary message. */
const DEFAULT_KEEP_ROUNDS = 3;
/** Per-finding budget inside the folded block. */
const FOLDED_FINDING_CHARS = 400;
/** Floor for the per-result cap so a small profile still gets usable evidence. */
const MIN_PER_RESULT_CHARS = 2_000;

export interface Finding {
  name: string;
  body: string;
}

/** Folded findings, carried across rounds by the caller. */
export interface FoldState {
  findings: Finding[];
  rounds: number;
}

export function createFoldState(): FoldState {
  return { findings: [], rounds: 0 };
}

export interface CompactOptions {
  /** Fold only once the transcript exceeds this many characters. */
  budget: number;
  /** Accumulated folded findings; mutated in place. */
  state: FoldState;
  /** How many trailing tool rounds to keep verbatim. */
  keepRounds?: number;
  /** Ceiling for the folded block itself. Defaults to a quarter of the budget. */
  maxFoldedChars?: number;
}

export interface CompactResult {
  messages: ChatMessage[];
  /** Rounds folded by this call (0 when nothing was over budget). */
  compactedRounds: number;
}

/**
 * Approximate transcript size. Characters rather than tokens on purpose: the
 * profile budgets are already expressed in characters (`maxContextChars`) and a
 * tokenizer would have to match whichever model the profile points at.
 */
export function estimateChars(messages: readonly ChatMessage[]): number {
  let total = 0;
  for (const m of messages) {
    total += m.content.length;
    if (m.toolCalls && m.toolCalls.length > 0) {
      total += JSON.stringify(m.toolCalls).length;
    }
  }
  return total;
}

/**
 * Cap for a single tool result.
 *
 * `maxContextChars` used to be applied per message, which let one fat result
 * legally consume the entire window and still pass the check. A fraction of the
 * budget leaves room for the prompt and for later rounds.
 */
export function perResultCap(profile: ModelProfile): number {
  return Math.max(MIN_PER_RESULT_CHARS, Math.floor(profile.maxContextChars / 3));
}

export function isFoldedBlock(message: ChatMessage): boolean {
  return message.role === 'system' && message.name === FOLDED_MARKER;
}

interface ToolRound {
  /** Index of the assistant message that opened the round. */
  start: number;
  /** Index after the last tool message of the round. */
  end: number;
  findings: Finding[];
}

/**
 * Group the transcript into tool rounds: one assistant message carrying
 * `toolCalls` plus the contiguous `tool` messages that answer it.
 *
 * Rounds are the unit of compaction because the OpenAI-compatible wire format
 * requires every `tool` message to reference a `tool_call_id` from the assistant
 * message before it. Dropping either half alone leaves an orphan the gateway
 * rejects.
 */
export function findToolRounds(messages: readonly ChatMessage[]): ToolRound[] {
  const rounds: ToolRound[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role !== 'assistant' || !m.toolCalls || m.toolCalls.length === 0) continue;

    let end = i + 1;
    const findings: Finding[] = [];
    while (end < messages.length && messages[end]!.role === 'tool') {
      const tool = messages[end]!;
      const body = tool.content.trim();
      if (body !== '') {
        findings.push({
          name: (tool.name ?? 'tool').trim() || 'tool',
          body: compactFinding(body, FOLDED_FINDING_CHARS),
        });
      }
      end += 1;
    }
    rounds.push({ start: i, end, findings });
    i = end - 1;
  }
  return rounds;
}

/** Render the folded block, keeping the newest findings when over the ceiling. */
function renderFoldedBlock(state: FoldState, maxChars: number): ChatMessage {
  const header =
    `Findings so far (compacted from ${String(state.rounds)} earlier tool round(s)). ` +
    `These are trimmed summaries, not raw payloads — re-run a tool if you need detail ` +
    `that is not here.`;

  const lines: string[] = [];
  let used = header.length;
  let kept = 0;
  for (let i = state.findings.length - 1; i >= 0; i--) {
    const f = state.findings[i]!;
    const line = `${f.name}: ${f.body}`;
    if (used + line.length + 1 > maxChars && lines.length > 0) break;
    lines.unshift(line);
    used += line.length + 1;
    kept += 1;
  }

  // Drop what no longer fits so the state cannot grow without bound.
  if (kept < state.findings.length) {
    state.findings = state.findings.slice(state.findings.length - kept);
  }

  const numbered = lines.map((l, i) => `${String(i + 1)}. ${l}`);
  return {
    role: 'system',
    name: FOLDED_MARKER,
    content: numbered.length === 0 ? header : `${header}\n\n${numbered.join('\n')}`,
  };
}

/**
 * Fold old tool rounds once the transcript outgrows the budget.
 *
 * Without this the transcript grows monotonically for the whole turn (up to 48
 * rounds for `jarvis`), so late rounds run with the system prompt and the user's
 * actual question pushed out of the window — the model loses the thread and
 * starts repeating tool calls.
 *
 * Deterministic on purpose: no extra model call, so compaction costs nothing in
 * latency or quota.
 */
export function compactMessages(
  messages: readonly ChatMessage[],
  options: CompactOptions,
): CompactResult {
  const keepRounds = options.keepRounds ?? DEFAULT_KEEP_ROUNDS;
  if (estimateChars(messages) <= options.budget) {
    return { messages: [...messages], compactedRounds: 0 };
  }

  const rounds = findToolRounds(messages);
  const foldable = rounds.slice(0, Math.max(0, rounds.length - keepRounds));
  if (foldable.length === 0) {
    return { messages: [...messages], compactedRounds: 0 };
  }

  const { state } = options;
  for (const round of foldable) {
    state.findings.push(...round.findings);
  }
  state.rounds += foldable.length;

  const priorIndex = messages.findIndex((m) => isFoldedBlock(m));
  const foldStart = foldable[0]!.start;
  const foldEnd = foldable[foldable.length - 1]!.end;
  const insertAt = priorIndex === -1 ? foldStart : Math.min(priorIndex, foldStart);

  const block = renderFoldedBlock(state, options.maxFoldedChars ?? Math.floor(options.budget / 4));

  const out: ChatMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (i === insertAt) out.push(block);
    if (i === priorIndex) continue;
    if (i >= foldStart && i < foldEnd) continue;
    out.push(messages[i]!);
  }
  if (insertAt >= messages.length) out.push(block);

  return { messages: out, compactedRounds: foldable.length };
}
