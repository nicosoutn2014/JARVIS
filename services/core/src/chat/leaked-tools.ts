import { randomUUID } from 'node:crypto';

/**
 * Recover tool calls that local models emit as plain JSON text instead of the
 * native tool-call channel. Shared by chat orchestrator and specialist executor.
 */
export function extractLeakedToolCalls(
  text: string,
  knownTools: readonly string[],
): Array<{ id: string; name: string; arguments: unknown }> {
  const calls: Array<{ id: string; name: string; arguments: unknown }> = [];
  if (!text || !text.includes('"name"')) return calls;
  const nameRe = /"name"\s*:\s*"([a-zA-Z_][a-zA-Z0-9_]*)"/g;
  const consumed: Array<[number, number]> = [];
  let m: RegExpExecArray | null;
  while ((m = nameRe.exec(text)) !== null) {
    const tool = m[1]!;
    if (!knownTools.includes(tool)) continue;
    const start = text.lastIndexOf('{', m.index);
    if (start < 0) continue;
    if (consumed.some(([s, e]) => start >= s && start <= e)) continue;
    let depth = 0;
    let end = -1;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) continue;
    consumed.push([start, end]);
    try {
      const obj = JSON.parse(text.slice(start, end + 1)) as {
        name?: unknown;
        arguments?: unknown;
        parameters?: unknown;
      };
      if (obj.name !== tool) continue;
      calls.push({
        id: randomUUID(),
        name: tool,
        arguments: obj.arguments ?? obj.parameters ?? {},
      });
    } catch {
      // Not a valid standalone JSON object — ignore.
    }
  }
  return calls;
}
