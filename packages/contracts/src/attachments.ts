import { z } from 'zod';

export const ATTACHMENT_MAX_COUNT = 4;
export const IMAGE_MAX_BYTES = 4 * 1024 * 1024;
export const PDF_MAX_BYTES = 8 * 1024 * 1024;
export const SPREADSHEET_MAX_BYTES = 4 * 1024 * 1024;
/** JSON body ceiling for /v1/chat when attachments are present (base64 overhead). */
export const CHAT_BODY_MAX_BYTES = 16 * 1024 * 1024;

export const ChatAttachmentKindSchema = z.enum(['image', 'pdf', 'spreadsheet']);
export type ChatAttachmentKind = z.infer<typeof ChatAttachmentKindSchema>;

export const AttachmentEncodingSchema = z.enum(['identity', 'gzip']);
export type AttachmentEncoding = z.infer<typeof AttachmentEncodingSchema>;

/** Wire payload from the desktop composer (base64, no data: prefix). */
export const ChatIncomingAttachmentSchema = z.object({
  name: z.string().min(1).max(240),
  mime: z.string().min(1).max(120),
  data: z.string().min(1).max(14_000_000),
  /** `gzip` = base64(gzip(raw bytes)). Default is raw base64. */
  encoding: AttachmentEncodingSchema.default('identity'),
});

export type ChatIncomingAttachment = z.infer<typeof ChatIncomingAttachmentSchema>;
export type ChatIncomingAttachmentDraft = z.input<typeof ChatIncomingAttachmentSchema>;

/** Metadata stamped on a chat turn; bytes live in a gzip sidecar. */
export const ChatAttachmentRefSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(240),
  mime: z.string().min(1).max(120),
  kind: ChatAttachmentKindSchema,
  bytes: z.number().int().nonnegative(),
  storedBytes: z.number().int().nonnegative(),
  encoding: z.literal('gzip'),
});

export type ChatAttachmentRef = z.infer<typeof ChatAttachmentRefSchema>;

const BLOCKED_NAME =
  /(^|\/)\.env($|\.)|\.(pem|key|p12|pfx|kdbx|asc)$/i;

const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;
const PDF_EXT = /\.pdf$/i;
const SHEET_EXT = /\.(csv|tsv|xlsx)$/i;

export function classifyAttachment(
  name: string,
  mime: string,
): ChatAttachmentKind | 'blocked' | 'unsupported' {
  const trimmed = name.trim();
  const lowerMime = mime.toLowerCase().split(';')[0]?.trim() ?? '';
  if (BLOCKED_NAME.test(trimmed)) return 'blocked';
  if (lowerMime.startsWith('image/') || IMAGE_EXT.test(trimmed)) {
    if (
      lowerMime === 'image/png' ||
      lowerMime === 'image/jpeg' ||
      lowerMime === 'image/jpg' ||
      lowerMime === 'image/webp' ||
      lowerMime === 'image/gif' ||
      IMAGE_EXT.test(trimmed)
    ) {
      return 'image';
    }
    return 'unsupported';
  }
  if (lowerMime === 'application/pdf' || PDF_EXT.test(trimmed)) return 'pdf';
  if (
    lowerMime === 'text/csv' ||
    lowerMime === 'text/tab-separated-values' ||
    lowerMime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    lowerMime === 'application/vnd.ms-excel' ||
    SHEET_EXT.test(trimmed)
  ) {
    if (/\.xls$/i.test(trimmed) && !/\.xlsx$/i.test(trimmed)) return 'unsupported';
    return 'spreadsheet';
  }
  return 'unsupported';
}

export function maxBytesForKind(kind: ChatAttachmentKind): number {
  if (kind === 'image') return IMAGE_MAX_BYTES;
  if (kind === 'pdf') return PDF_MAX_BYTES;
  return SPREADSHEET_MAX_BYTES;
}

export function imageMimeFromName(name: string, mime: string): ChatImageMime {
  const lower = mime.toLowerCase().split(';')[0]?.trim() ?? '';
  if (lower === 'image/jpeg' || lower === 'image/jpg' || /\.jpe?g$/i.test(name)) {
    return 'image/jpeg';
  }
  if (lower === 'image/webp' || /\.webp$/i.test(name)) return 'image/webp';
  if (lower === 'image/gif' || /\.gif$/i.test(name)) return 'image/gif';
  return 'image/png';
}

export type ChatImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
