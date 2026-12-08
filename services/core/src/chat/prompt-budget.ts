import type { ChatMessage } from '@jarvis/contracts';
import {
  looksLikeOutputRecall,
  shouldNudgeProjectTools,
  userAffirmsHandoff,
} from './system-prompt.js';

/** Recent user+assistant pairs sent verbatim. Older turns become one summary. */
export const MODEL_HISTORY_TURNS = 6;
const OLDER_LINE_CHARS = 80;
const OLDER_BLOCK_CHARS = 1_200;

/**
 * Playbook / domain / dossier / brain TOC are expensive and rarely needed for
 * ACKs, greetings, or “dale” after a handoff offer.
 */
export function needsHeavyProjectContext(userMessage: string): boolean {
  if (looksLikeOutputRecall(userMessage)) return true;
  if (userAffirmsHandoff(userMessage)) return false;
  return shouldNudgeProjectTools(userMessage);
}

export function historyHasAttachmentExtract(
  history: readonly ChatMessage[],
  brief?: string,
): boolean {
  const blob = history.map((m) => m.content).join('\n');
  if (/\[Attached files\]|Attached: /.test(blob)) return true;
  const needle = brief?.trim().slice(0, 80) ?? '';
  return needle.length >= 20 && blob.includes(needle);
}

export function trimHistoryForModel(history: readonly ChatMessage[]): ChatMessage[] {
  const keep = MODEL_HISTORY_TURNS * 2;
  if (history.length <= keep) return [...history];
  const older = history.slice(0, history.length - keep);
  const recent = history.slice(-keep);
  const summary = summarizeOlderTurns(older);
  if (summary === '') return [...recent];
  return [{ role: 'system', content: summary }, ...recent];
}

function summarizeOlderTurns(older: readonly ChatMessage[]): string {
  const lines = ['Earlier in this chat (summarized):'];
  for (const m of older) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const clip = m.content.replace(/\s+/g, ' ').trim().slice(0, OLDER_LINE_CHARS);
    if (clip === '') continue;
    const who = m.role === 'user' ? 'User' : 'Jarvis';
    const more = m.content.trim().length > OLDER_LINE_CHARS ? '…' : '';
    lines.push(`${who}: ${clip}${more}`);
  }
  if (lines.length === 1) return '';
  return lines.join('\n').slice(0, OLDER_BLOCK_CHARS);
}
