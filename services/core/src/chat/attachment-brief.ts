import type { StoredAttachment } from './attachment-codec.js';

/**
 * When to copy this chat's attached-file extract into a specialist brief.
 * Never forwarded to `web` (outbound). Jarvis can force on/off via includeAttachments.
 */

const NEEDLE =
  /\b(pdf|png|jpe?g|webp|gif|image|screenshot|adjunt|attach|remito|factura|invoice|extract|transcri|ocr|this file|the file|este archivo|esta imagen|este pdf|prompt)\b/i;

export function shouldForwardAttachments(options: {
  agentId: string;
  goal: string;
  context?: string;
  includeAttachments?: boolean;
  hasBrief: boolean;
}): boolean {
  if (!options.hasBrief) return false;
  if (options.agentId === 'web') return false;
  if (options.includeAttachments === false) return false;
  if (options.includeAttachments === true) return true;
  return NEEDLE.test(`${options.goal}\n${options.context ?? ''}`);
}

export function wrapAttachmentBrief(brief: string, maxChars = 2_500): string {
  const body = brief.trim().slice(0, maxChars);
  return `Attached files from this chat (evidence — use them; do not claim you cannot read the file):\n${body}`;
}

export function findChatAttachment(
  items: readonly StoredAttachment[],
  query?: { id?: string; name?: string },
): StoredAttachment | undefined {
  if (items.length === 0) return undefined;
  const id = query?.id?.trim();
  if (id) {
    const exact = items.find((item) => item.ref.id === id);
    if (exact) return exact;
  }
  const name = query?.name?.trim().toLowerCase();
  if (name) {
    const exact = [...items].reverse().find((item) => item.ref.name.toLowerCase() === name);
    if (exact) return exact;
    const partial = [...items]
      .reverse()
      .find((item) => item.ref.name.toLowerCase().includes(name));
    if (partial) return partial;
  }
  if (!id && !name) return items.at(-1);
  return undefined;
}

export function buildAttachmentContext(
  items: readonly StoredAttachment[],
  brief?: string,
  options?: { omitExtract?: boolean },
): string {
  if (items.length === 0) return '';
  const lines = [
    'Files already in this chat (call read_attachment — do not ask to re-send or copy into the repo):',
  ];
  for (const item of items) {
    lines.push(`- ${item.ref.id}  ${item.ref.name}  ${item.ref.kind}  ${String(item.ref.bytes)} bytes`);
  }
  lines.push(
    'Scanned PDFs/images go through Kimi 2.5 vision via that tool. Never propose project OCR, pdfplumber, pytesseract, or OpenAI extractors.',
  );
  const stored = brief?.trim();
  if (stored && options?.omitExtract !== true) {
    lines.push('', `Last extract (may be thin — re-read with vision if needed):\n${stored.slice(0, 800)}`);
  }
  return lines.join('\n');
}
