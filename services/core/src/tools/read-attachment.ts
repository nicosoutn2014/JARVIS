import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { z } from 'zod';
import type { ToolDeclaration } from '@jarvis/contracts';
import { resolveCreatableContainedPath, toProjectRelative } from '@jarvis/project-sandbox';
import { findChatAttachment } from '../chat/attachment-brief.js';
import { readStoredAttachment } from '../chat/attachments.js';
import { safeAttachmentFilename } from '../chat/open-attachment.js';
import { isLobbyProject } from '../project/lobby.js';
import type { RegisteredTool } from './types.js';

export const ReadAttachmentInputSchema = z.object({
  action: z.enum(['list', 'read', 'save']).default('read'),
  id: z.string().min(1).max(80).optional(),
  name: z.string().min(1).max(240).optional(),
  /** Default true: scanned PDFs/images go through Kimi 2.5. */
  vision: z.boolean().default(true),
  /** Project-relative dest for action=save (default data/inbox/<filename>). */
  dest: z.string().min(1).max(240).optional(),
});

export const ReadAttachmentOutputSchema = z.object({
  action: z.enum(['list', 'read', 'save']),
  attachments: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        kind: z.enum(['image', 'pdf', 'spreadsheet']),
        bytes: z.number().int().nonnegative(),
      }),
    )
    .optional(),
  id: z.string().optional(),
  name: z.string().optional(),
  kind: z.enum(['image', 'pdf', 'spreadsheet']).optional(),
  content: z.string().optional(),
  usedVision: z.boolean().optional(),
  savedPath: z.string().optional(),
  hint: z.string(),
});

export const readAttachmentDeclaration: ToolDeclaration = {
  name: 'read_attachment',
  description:
    'Reopen a PDF/image/spreadsheet already attached in this chat (by id or filename). ' +
    'Do not ask the user to re-send it or copy it into the repo. ' +
    'action=list catalogs stored files. action=read extracts text; scanned PDFs/images are transcribed with Kimi 2.5 vision. ' +
    'action=save writes the original bytes into the project (default data/inbox/<name>) so a project extractor can run on the real file.',
  requiredLevel: 0,
  reversible: true,
  timeoutMs: 90_000,
  maxOutputBytes: 48_000,
};

export const readAttachmentTool: RegisteredTool<
  typeof ReadAttachmentInputSchema,
  typeof ReadAttachmentOutputSchema
> = {
  declaration: readAttachmentDeclaration,
  inputSchema: ReadAttachmentInputSchema,
  outputSchema: ReadAttachmentOutputSchema,
  async execute(input, ctx) {
    const items = ctx.store.listAttachments();
    if (input.action === 'list') {
      return {
        action: 'list',
        attachments: items.map((item) => ({
          id: item.ref.id,
          name: item.ref.name,
          kind: item.ref.kind,
          bytes: item.ref.bytes,
        })),
        hint:
          items.length === 0
            ? 'No files stored in this chat. The user must attach one in the composer.'
            : 'Call action=read or action=save with id or name. Do not ask them to drop the file into the repo.',
      };
    }
    const found = findChatAttachment(items, {
      ...(input.id !== undefined ? { id: input.id } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
    });
    if (!found) {
      return {
        action: input.action,
        hint:
          items.length === 0
            ? 'No files stored in this chat. The user must attach one in the composer.'
            : `No match. Stored: ${items.map((item) => item.ref.name).join(', ')}.`,
      };
    }
    if (input.action === 'save') {
      if (isLobbyProject(ctx.project)) {
        return {
          action: 'save',
          hint: 'Mount a project first — cannot save a chat file into the lobby.',
        };
      }
      const destRel =
        input.dest?.trim() ||
        path.posix.join('data', 'inbox', safeAttachmentFilename(found.ref.name));
      const abs = await resolveCreatableContainedPath(ctx.project.rootPath, destRel);
      await mkdir(path.dirname(abs), { recursive: true });
      await writeFile(abs, gunzipSync(found.gzip));
      const savedPath = toProjectRelative(ctx.project.rootPath, abs);
      return {
        action: 'save',
        id: found.ref.id,
        name: found.ref.name,
        kind: found.ref.kind,
        savedPath,
        hint: `Saved original bytes to ${savedPath}. Run the project extractor on that path.`,
      };
    }
    const read = await readStoredAttachment(found, {
      vision: input.vision,
      signal: ctx.signal,
      ...(ctx.harness !== undefined
        ? { provider: ctx.harness.provider, resolveProfile: ctx.harness.resolveProfile }
        : {}),
    });
    ctx.store.rememberAttachmentBrief(`### ${read.name} (${read.kind})\n${read.content}`);
    return {
      action: 'read',
      id: read.id,
      name: read.name,
      kind: read.kind,
      content: read.content,
      usedVision: read.usedVision,
      hint: read.usedVision
        ? 'Kimi 2.5 transcribed the scan. Apply the user’s extract prompt to this content.'
        : 'Use this extract. If it looks empty/scanned, call again with vision=true.',
    };
  },
};
