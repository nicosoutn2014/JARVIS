import { open, readFile } from 'node:fs/promises';
import { z } from 'zod';
import { PDF_MAX_BYTES, type ToolDeclaration } from '@jarvis/contracts';
import { resolveContainedFile, toProjectRelative } from '@jarvis/project-sandbox';
import { extractPdfText, isSparsePdfText } from '../chat/attachments.js';
import type { RegisteredTool } from './types.js';

const DEFAULT_MAX_BYTES = 256 * 1024;
const HARD_MAX_BYTES = 1024 * 1024;

export const ReadFileInputSchema = z.object({
  path: z.string().min(1),
  maxBytes: z.number().int().positive().max(HARD_MAX_BYTES).default(DEFAULT_MAX_BYTES),
});

export const ReadFileOutputSchema = z.object({
  path: z.string(),
  content: z.string(),
  encoding: z.literal('utf8'),
  truncated: z.boolean(),
  bytesRead: z.number().int().nonnegative(),
});

export const readFileDeclaration: ToolDeclaration = {
  name: 'read_file',
  description:
    'Read a UTF-8 text file inside the active project. PDFs return extracted text (scans may be thin). Other binaries are rejected. Output is capped.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 10_000,
  maxOutputBytes: HARD_MAX_BYTES + 4096,
};

/** Heuristic: NUL byte or too many non-text bytes ⇒ binary. */
export function detectBinary(buf: Buffer): boolean {
  if (buf.includes(0)) return true;
  if (buf.length === 0) return false;
  let suspicious = 0;
  const sample = Math.min(buf.length, 8192);
  for (let i = 0; i < sample; i++) {
    const b = buf[i]!;
    // Allow tab, LF, CR, and printable ASCII / high UTF-8 bytes.
    if (b === 9 || b === 10 || b === 13) continue;
    if (b < 32) suspicious += 1;
  }
  return suspicious / sample > 0.3;
}

export const readFileTool: RegisteredTool<typeof ReadFileInputSchema, typeof ReadFileOutputSchema> =
  {
    declaration: readFileDeclaration,
    inputSchema: ReadFileInputSchema,
    outputSchema: ReadFileOutputSchema,
    async execute(input, ctx) {
      const abs = await resolveContainedFile(ctx.project.rootPath, input.path);
      if (/\.pdf$/i.test(input.path)) {
        const buf = await readFile(abs);
        if (buf.length > PDF_MAX_BYTES) {
          throw new Error(`attachment_too_large:${input.path}`);
        }
        const extracted = await extractPdfText(buf, input.path);
        const note = isSparsePdfText(extracted)
          ? '\n\n(Little extractable text — likely a scan. Use the chat attachment extract if the user attached this PDF.)'
          : '';
        return {
          path: toProjectRelative(ctx.project.rootPath, abs),
          content: `${extracted}${note}`,
          encoding: 'utf8' as const,
          truncated: false,
          bytesRead: buf.length,
        };
      }
      const maxBytes = Math.min(input.maxBytes, HARD_MAX_BYTES);
      const handle = await open(abs, 'r');
      try {
        const { size } = await handle.stat();
        const toRead = Math.min(size, maxBytes);
        const buf = Buffer.alloc(toRead);
        const { bytesRead } = await handle.read(buf, 0, toRead, 0);
        const slice = buf.subarray(0, bytesRead);
        if (detectBinary(slice)) {
          throw new Error('binary_file');
        }
        const truncated = size > bytesRead;
        return {
          path: toProjectRelative(ctx.project.rootPath, abs),
          content: slice.toString('utf8'),
          encoding: 'utf8' as const,
          truncated,
          bytesRead,
        };
      } finally {
        await handle.close();
      }
    },
  };
