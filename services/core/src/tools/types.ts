import type { z } from 'zod';
import type { JarvisEvent, ToolCall, ToolDeclaration, ToolResult } from '@jarvis/contracts';
import type { Project } from '@jarvis/contracts';
import type { CoreStore } from '../store.js';

export interface ToolContext {
  project: Project;
  sessionId: string;
  store: CoreStore;
  /** Soft abort signal for timeouts/cancellation. */
  signal: AbortSignal;
  /** Optional event sink (e.g. brain.node.read during tool execution). */
  onEvent?: (event: JarvisEvent) => void;
}

export interface RegisteredTool<TIn extends z.ZodType, TOut extends z.ZodType> {
  declaration: ToolDeclaration;
  inputSchema: TIn;
  outputSchema: TOut;
  execute: (input: z.infer<TIn>, ctx: ToolContext) => Promise<z.infer<TOut>>;
}

export type AnyRegisteredTool = RegisteredTool<z.ZodType, z.ZodType>;

export interface ToolInvokeResult {
  call: ToolCall;
  result: ToolResult;
  events: JarvisEvent[];
}
