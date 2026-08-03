import { z } from 'zod';

export const MailSignatureSchema = z.object({
  kind: z.enum(['image', 'text']),
  /** Plain-text signature (always set for preview/plain part). */
  text: z.string().min(1).max(500),
  /** PNG base64 (no data: prefix) when kind=image. */
  imageBase64: z.string().min(1).optional(),
  imageMime: z.literal('image/png').optional(),
});

/** Staged outbound mail shown in the cinematic draft HUD (not yet sent). */
export const MailDraftSchema = z.object({
  id: z.string().min(1).max(80),
  account: z.string().min(1).max(200),
  to: z.string().min(1).max(400),
  subject: z.string().min(1).max(300),
  /** Message body without signature. */
  body: z.string().min(1).max(20_000),
  signature: MailSignatureSchema,
  inReplyToUid: z.number().int().positive().optional(),
  inReplyToMessageId: z.string().max(300).optional(),
  folder: z.string().max(80).optional(),
  createdAt: z.string(),
});

export type MailSignature = z.infer<typeof MailSignatureSchema>;
export type MailDraft = z.infer<typeof MailDraftSchema>;

/** One inbound message card in the cinematic unread/preview HUD (max 4). */
export const MailPreviewItemSchema = z.object({
  uid: z.number().int().positive(),
  account: z.string().min(1).max(200),
  folder: z.string().min(1).max(80),
  subject: z.string().min(1).max(300),
  from: z.string().min(1).max(400),
  date: z.string(),
  unseen: z.boolean(),
  /** Short body snippet for HUD (not full message). */
  snippet: z.string().min(1).max(800),
  truncated: z.boolean().default(false),
});

/** Bundle shown when the user asks to see unread (or matching) mail. */
export const MailPreviewSchema = z.object({
  title: z.string().min(1).max(80).default('Unread mail'),
  totalMatching: z.number().int().min(0).max(10_000),
  messages: z.array(MailPreviewItemSchema).max(4),
  createdAt: z.string(),
});

export type MailPreviewItem = z.infer<typeof MailPreviewItemSchema>;
export type MailPreview = z.infer<typeof MailPreviewSchema>;
