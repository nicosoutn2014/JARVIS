import { z } from 'zod';
import { PermissionLevelSchema } from './permission.js';

/**
 * Static declaration of a tool. Tools are registered in the core's tool
 * registry; the LLM only ever sees this metadata, never the implementation.
 */
export const ToolDeclarationSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/, { error: 'tool names are snake_case identifiers' }),
  description: z.string().min(1),
  /** Minimum permission level required to invoke this tool. */
  requiredLevel: PermissionLevelSchema,
  reversible: z.boolean(),
  timeoutMs: z.number().int().positive(),
  /** Hard cap on serialized output size returned to the model. */
  maxOutputBytes: z.number().int().positive(),
});

/** A tool invocation proposed by the model and executed by the core. */
export const ToolCallSchema = z.object({
  id: z.uuid(),
  sessionId: z.uuid(),
  toolName: z.string().min(1),
  /** Validated against the tool's own input schema before execution. */
  input: z.unknown(),
  requestedAt: z.iso.datetime(),
});

export const ToolResultStatusSchema = z.enum(['ok', 'error', 'timeout', 'cancelled', 'denied']);

export const ToolResultSchema = z.object({
  toolCallId: z.uuid(),
  status: ToolResultStatusSchema,
  /** Present when status is "ok". Shape depends on the tool's output schema. */
  output: z.unknown().optional(),
  /** Present when status is not "ok". Never contains secrets. */
  error: z.string().optional(),
  durationMs: z.number().nonnegative(),
  /** True when output was cut at maxOutputBytes. */
  truncated: z.boolean().default(false),
});

export type ToolDeclaration = z.infer<typeof ToolDeclarationSchema>;
export type ToolCall = z.infer<typeof ToolCallSchema>;
export type ToolResult = z.infer<typeof ToolResultSchema>;
export type ToolResultStatus = z.infer<typeof ToolResultStatusSchema>;
