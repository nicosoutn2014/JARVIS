import type { ChatMessage } from '@jarvis/contracts';

const DEFAULT_MAX_CHARS = 3_500;
const PER_FINDING_CHARS = 480;

function compactFinding(text: string, maxChars: number): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  if (oneLine.length <= maxChars) return oneLine;
  return `${oneLine.slice(0, maxChars - 1)}…`;
}

/**
 * Build a durable research checkpoint when the tool-round budget is exhausted.
 * Persisted as the assistant turn so the next “continue” message still has the
 * evidence (working memory does not keep raw tool messages).
 */
export function buildToolRoundCheckpoint(options: {
  userMessage: string;
  messages: ChatMessage[];
  maxRounds: number;
  maxChars?: number;
}): string {
  const budget = options.maxChars ?? DEFAULT_MAX_CHARS;
  const findings: Array<{ name: string; body: string }> = [];
  for (const m of options.messages) {
    if (m.role !== 'tool') continue;
    const body = m.content.trim();
    if (body === '') continue;
    findings.push({
      name: (m.name ?? 'tool').trim() || 'tool',
      body: compactFinding(body, PER_FINDING_CHARS),
    });
  }

  const question = compactFinding(options.userMessage, 280);
  const header =
    `I hit the tool budget (${String(options.maxRounds)} rounds) mid-research. ` +
    `Here is a checkpoint of what I found so far — say “continue” and I’ll pick up ` +
    `from this with a fresh budget.`;

  if (findings.length === 0) {
    return (
      `${header}\n\nQuestion: ${question}\n\n` +
      `No tool findings landed in this turn. Ask me to continue and I’ll retry the dig-in.`
    );
  }

  // Prefer the newest findings when we must trim.
  const lines: string[] = [];
  let used = header.length + question.length + 48;
  for (let i = findings.length - 1; i >= 0; i--) {
    const f = findings[i]!;
    const line = `${findings.length - lines.length}. ${f.name}: ${f.body}`;
    if (used + line.length + 1 > budget && lines.length > 0) break;
    lines.unshift(line);
    used += line.length + 1;
  }

  const omitted = findings.length - lines.length;
  const omitNote =
    omitted > 0 ? `\n\n(${String(omitted)} earlier tool result(s) omitted for size.)` : '';

  return (
    `${header}\n\nQuestion: ${question}\n\nFindings:\n` + lines.join('\n') + omitNote
  );
}
