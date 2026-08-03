import type { z } from 'zod';
import type {
  JarvisEvent,
  ModelProfile,
  Project,
  ToolCall,
  ToolDeclaration,
  ToolResult,
} from '@jarvis/contracts';
import type { ModelProvider } from '@jarvis/model-gateway';
import type { PermissionEngine } from '@jarvis/permissions';
import type { CoreStore } from '../store.js';

/** Runtime needed for jarvis-only `delegate` into the harness executor. */
export interface ToolHarnessRuntime {
  provider: ModelProvider;
  resolveProfile: (profileId: string) => ModelProfile;
  permissions?: PermissionEngine;
}

export interface ToolContext {
  project: Project;
  sessionId: string;
  store: CoreStore;
  /** Soft abort signal for timeouts/cancellation. */
  signal: AbortSignal;
  /** Optional event sink (e.g. brain.node.read during tool execution). */
  onEvent?: (event: JarvisEvent) => void;
  /** Present when the chat runtime can nest specialist agents. */
  harness?: ToolHarnessRuntime;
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
