import { z } from 'zod';

/**
 * Tiered permission levels (docs/security/threat-model.md):
 * 0 safe reads · 1 reversible changes · 2 significant local impact ·
 * 3 external actions · 4 denied by default.
 */
export const PermissionLevelSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]);

export const PermissionRequestStatusSchema = z.enum([
  'pending',
  'approved',
  'rejected',
  'expired',
  'cancelled',
]);

/**
 * A request the core presents to the user before performing a gated action.
 * The LLM can propose one but can never approve it; approval only comes from
 * the user through the UI.
 */
export const PermissionRequestSchema = z.object({
  id: z.uuid(),
  sessionId: z.uuid(),
  projectId: z.uuid(),
  /** Human-readable summary of what will happen, e.g. "Run pnpm test". */
  actionSummary: z.string().min(1).max(500),
  /** Exact machine-readable scope, e.g. ["write:src/**", "exec:pnpm test"]. */
  scope: z.array(z.string().min(1)).min(1),
  level: PermissionLevelSchema,
  reversible: z.boolean(),
  /** Project-relative files or commands affected, shown to the user. */
  affected: z.array(z.string()).default([]),
  expiresAt: z.union([z.literal('session-end'), z.iso.datetime()]),
  status: PermissionRequestStatusSchema,
  requestedAt: z.iso.datetime(),
  /** Dry-run diff or command preview shown to the user before approval. */
  preview: z.string().max(50_000).optional(),
});

/** Proof of an approval, persisted to the audit log. */
export const PermissionReceiptSchema = z.object({
  id: z.uuid(),
  requestId: z.uuid(),
  sessionId: z.uuid(),
  projectId: z.uuid(),
  scope: z.array(z.string().min(1)).min(1),
  expiresAt: z.union([z.literal('session-end'), z.iso.datetime()]),
  /** Only a human can approve. */
  approvedBy: z.literal('user'),
  createdAt: z.iso.datetime(),
});

export type PermissionLevel = z.infer<typeof PermissionLevelSchema>;
export type PermissionRequestStatus = z.infer<typeof PermissionRequestStatusSchema>;
export type PermissionRequest = z.infer<typeof PermissionRequestSchema>;
export type PermissionReceipt = z.infer<typeof PermissionReceiptSchema>;
