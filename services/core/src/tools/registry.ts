import { randomUUID } from 'node:crypto';
import type { JarvisEvent, ToolCall, ToolDeclaration, ToolResult } from '@jarvis/contracts';
import { ToolCallSchema, ToolResultSchema } from '@jarvis/contracts';
import { isSandboxError } from '@jarvis/project-sandbox';
import type { Project } from '@jarvis/contracts';
import { evaluateTool, type PermissionEngine } from '@jarvis/permissions';
import type { CoreStore } from '../store.js';
import { listFilesTool } from './list-files.js';
import { readFileTool } from './read-file.js';
import { readAttachmentTool } from './read-attachment.js';
import { searchTextTool } from './search-text.js';
import { writePatchTool, previewWritePatch } from './write-patch.js';
import { renamePathTool, previewRenamePath } from './rename-path.js';
import { runCommandTool, previewRunCommand } from './run-command.js';
import { brainQueryTool } from './brain-query.js';
import { brainNeighborsTool } from './brain-neighbors.js';
import { brainPathTool } from './brain-path.js';
import { brainSearchTool } from './brain-search.js';
import { memorySearchTool, memoryProposeTool, previewMemoryPropose } from './memory.js';
import { memoryForgetTool, memoryUpdateTool } from './memory-mutate.js';
import { gitStatusTool, gitDiffTool, gitLogTool } from './git-read.js';
import {
  createBranchTool,
  stageFilesTool,
  createCommitTool,
  previewCreateBranch,
  previewStageFiles,
  previewCreateCommit,
} from './git-write.js';
import { runTestsTool, previewRunTests } from './run-tests.js';
import {
  startServiceTool,
  stopServiceTool,
  readServiceLogsTool,
  previewStartService,
} from './services.js';
import { browserSessionTool, previewBrowserSession } from './browser-session.js';
import { openUrlsTool, previewOpenUrls } from './open-urls.js';
import { findProjectTool, selectProjectTool } from './project-select.js';
import { delegateTool } from './delegate.js';
import { cancelJobTool } from './cancel-job.js';
import {
  statsSnapshotTool,
  statsCollectTool,
  statsMarkBriefedTool,
  statsConceptTool,
  statsHudTool,
} from './stats-tools.js';
import { sessionDossierTool } from './session-dossier.js';
import { mailInboxTool } from './mail-inbox.js';
import { autonomyLedgerTool, sentryIssuesTool } from './autonomy-tools.js';
import { opsBriefTool } from './ops-brief.js';
import { mailTriageTool } from './mail-triage.js';
import { mongoQueryTool, previewMongoQuery } from './mongo-query.js';
import { mongoSchemaTool, previewMongoSchema } from './mongo-schema.js';
import { presentResultTool } from './present-result.js';
import { saveResultPanelTool } from './save-result-panel.js';
import { cloudwatchLogsTool, previewCloudwatchLogs } from './cloudwatch-logs.js';
import { saveConversationTool } from './save-conversation.js';
import { evaluateSpecAutoApprove } from './spec-auto-approve.js';
import type { AnyRegisteredTool, ToolHarnessRuntime, ToolInvokeResult } from './types.js';

export const toolRegistry: ReadonlyMap<string, AnyRegisteredTool> = new Map(
  [
    listFilesTool,
    readFileTool,
    readAttachmentTool,
    searchTextTool,
    writePatchTool,
    renamePathTool,
    runCommandTool,
    statsSnapshotTool,
    statsCollectTool,
    statsMarkBriefedTool,
    statsConceptTool,
    statsHudTool,
    mongoQueryTool,
    mongoSchemaTool,
    presentResultTool,
    saveResultPanelTool,
    cloudwatchLogsTool,
    mailInboxTool,
    mailTriageTool,
    autonomyLedgerTool,
    sentryIssuesTool,
    opsBriefTool,
    sessionDossierTool,
    brainQueryTool,
    brainNeighborsTool,
    brainPathTool,
    brainSearchTool,
    memorySearchTool,
    memoryProposeTool,
    memoryForgetTool,
    memoryUpdateTool,
    gitStatusTool,
    gitDiffTool,
    gitLogTool,
    createBranchTool,
    stageFilesTool,
    createCommitTool,
    runTestsTool,
    startServiceTool,
    stopServiceTool,
    readServiceLogsTool,
    browserSessionTool,
    openUrlsTool,
    findProjectTool,
    selectProjectTool,
    saveConversationTool,
    delegateTool,
    cancelJobTool,
  ].map((t) => [t.declaration.name, t]),
);

function truncateOutput(
  output: unknown,
  maxBytes: number,
): { output: unknown; truncated: boolean } {
  const serialized = JSON.stringify(output);
  if (serialized === undefined) return { output, truncated: false };
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes <= maxBytes) return { output, truncated: false };
  return {
    output: {
      truncated: true,
      reason: 'maxOutputBytes exceeded',
      preview: serialized.slice(0, Math.min(2000, maxBytes)),
    },
    truncated: true,
  };
}

function mapError(err: unknown): {
  status: ToolResult['status'];
  error: string;
  security: boolean;
} {
  if (err instanceof Error && err.message === 'cancelled') {
    return { status: 'cancelled', error: 'Tool invocation cancelled', security: false };
  }
  if (err instanceof Error && err.message === 'binary_file') {
    return {
      status: 'error',
      error: 'File appears to be binary and cannot be read as text',
      security: false,
    };
  }
  if (err instanceof Error && err.message === 'timeout') {
    return { status: 'timeout', error: 'Tool timed out', security: false };
  }
  if (isSandboxError(err)) {
    const security = err.code === 'escape' || err.code === 'invalid';
    return { status: 'error', error: err.message, security };
  }
  if (err instanceof Error) {
    return { status: 'error', error: err.message, security: false };
  }
  return { status: 'error', error: 'Unknown tool error', security: false };
}

export async function invokeTool(options: {
  toolName: string;
  input: unknown;
  project: Project;
  sessionId: string;
  store: CoreStore;
  permissions?: PermissionEngine;
  /**
   * Per-agent allowlist. Hiding a tool from modelToolDefinitions is not enough —
   * the model can still name it. When set, tools outside this set are denied.
   */
  allowedTools?: readonly string[];
  /** Fired as events are produced (needed so chat can stream permission.requested). */
  onEvent?: (event: JarvisEvent) => void;
  /** Required for jarvis `delegate` — omitted for specialists (no recursion). */
  harness?: ToolHarnessRuntime;
  /** Calling agent id — used for path-scoped auto-approve (spec agent → specs/). */
  agentId?: string;
}): Promise<ToolInvokeResult> {
  const { toolName, input, project, sessionId, store } = options;
  const events: JarvisEvent[] = [];
  const push = (event: JarvisEvent): void => {
    events.push(event);
    options.onEvent?.(event);
  };

  const tool = toolRegistry.get(toolName);

  const call: ToolCall = ToolCallSchema.parse({
    id: randomUUID(),
    sessionId,
    toolName,
    input,
    requestedAt: new Date().toISOString(),
  });
  push({ type: 'tool.called', call });

  const started = Date.now();

  if (options.allowedTools !== undefined && !options.allowedTools.includes(toolName)) {
    const result = ToolResultSchema.parse({
      toolCallId: call.id,
      status: 'denied',
      error: `Tool "${toolName}" is not allowed for this agent`,
      durationMs: Date.now() - started,
      truncated: false,
    });
    push({ type: 'tool.completed', result });
    const audit = store.appendAudit({
      sessionId,
      actor: 'system',
      category: 'security',
      summary: `Allowlist denied ${toolName}`,
      data: { toolCallId: call.id, allowedTools: options.allowedTools },
    });
    push({ type: 'audit.logged', entry: audit });
    return { call, result, events };
  }

  if (!tool) {
    const result = ToolResultSchema.parse({
      toolCallId: call.id,
      status: 'error',
      error: `Unknown tool: ${toolName}`,
      durationMs: Date.now() - started,
      truncated: false,
    });
    push({ type: 'tool.completed', result });
    store.appendAudit({
      sessionId,
      actor: 'system',
      category: 'tool',
      summary: `Unknown tool ${toolName}`,
      data: { toolCallId: call.id },
    });
    return { call, result, events };
  }

  const parsed = tool.inputSchema.safeParse(input);
  if (!parsed.success) {
    const result = ToolResultSchema.parse({
      toolCallId: call.id,
      status: 'error',
      error: `Invalid input: ${parsed.error.message}`,
      durationMs: Date.now() - started,
      truncated: false,
    });
    push({ type: 'tool.completed', result });
    return { call, result, events };
  }

  // Permission gate for level ≥ 1.
  const evaluation = evaluateTool(tool.declaration, parsed.data);
  if (evaluation.denied || evaluation.level === 4) {
    const result = ToolResultSchema.parse({
      toolCallId: call.id,
      status: 'denied',
      error: evaluation.denied ?? 'Denied by default',
      durationMs: Date.now() - started,
      truncated: false,
    });
    push({ type: 'tool.completed', result });
    const audit = store.appendAudit({
      sessionId,
      actor: 'system',
      category: 'security',
      summary: `Denied ${toolName}: ${result.error}`,
      data: { toolCallId: call.id },
    });
    push({ type: 'audit.logged', entry: audit });
    return { call, result, events };
  }

  const specGate = evaluateSpecAutoApprove(options.agentId, toolName, parsed.data);
  if (specGate.kind === 'deny') {
    const result = ToolResultSchema.parse({
      toolCallId: call.id,
      status: 'denied',
      error: specGate.reason,
      durationMs: Date.now() - started,
      truncated: false,
    });
    push({ type: 'tool.completed', result });
    const audit = store.appendAudit({
      sessionId,
      actor: 'system',
      category: 'security',
      summary: `Denied ${toolName}: ${specGate.reason}`,
      data: { toolCallId: call.id, agentId: options.agentId },
    });
    push({ type: 'audit.logged', entry: audit });
    return { call, result, events };
  }
  const skipPermissionUi = specGate.kind === 'auto_approve';
  if (skipPermissionUi) {
    store.appendAudit({
      sessionId,
      actor: 'system',
      category: 'permission',
      summary: `Auto-approved ${toolName} (${specGate.reason})`,
      data: { toolCallId: call.id, agentId: options.agentId },
    });
  }

  if (evaluation.level >= 1 && !skipPermissionUi) {
    if (!options.permissions) {
      const result = ToolResultSchema.parse({
        toolCallId: call.id,
        status: 'denied',
        error: 'Permission engine not configured',
        durationMs: Date.now() - started,
        truncated: false,
      });
      push({ type: 'tool.completed', result });
      return { call, result, events };
    }

    let preview: string | undefined;
    if (toolName === 'write_patch') {
      try {
        preview = await previewWritePatch(
          project.rootPath,
          parsed.data as Parameters<typeof previewWritePatch>[1],
        );
      } catch (err: unknown) {
        // A preview that fails on containment is a blocked escape attempt, not
        // a cosmetic error — it must reach the audit log like any other one.
        const mapped = mapError(err);
        const result = ToolResultSchema.parse({
          toolCallId: call.id,
          status: mapped.status,
          error: mapped.error,
          durationMs: Date.now() - started,
          truncated: false,
        });
        push({ type: 'tool.completed', result });
        const audit = store.appendAudit({
          sessionId,
          actor: 'system',
          category: mapped.security ? 'security' : 'tool',
          summary: mapped.security
            ? `Blocked ${toolName}: ${mapped.error}`
            : `${toolName} preview failed: ${mapped.error}`,
          data: { toolCallId: call.id },
        });
        push({ type: 'audit.logged', entry: audit });
        return { call, result, events };
      }
    } else if (toolName === 'rename_path') {
      preview = previewRenamePath(parsed.data as { from: string; to: string });
    } else if (toolName === 'save_result_panel') {
      const body = parsed.data as {
        path?: string;
        name?: string;
        saveAll?: boolean;
        panel?: { kind?: string; title?: string };
      };
      if (body.path) {
        const kind = body.panel?.kind ?? 'panel';
        const title = body.panel?.title ? `: ${body.panel.title}` : '';
        preview = `Save ${kind}${title} → ${body.path}`;
      } else {
        const folder = body.name
          ? `specs/proposals/YYYY-MM-DD-${body.name}`
          : 'specs/proposals/YYYY-MM-DD-{active}';
        preview = body.saveAll
          ? `Save all Result panels → ${folder}/`
          : `Save Result panel → ${folder}/`;
      }
    } else if (toolName === 'run_command') {
      const argv = (parsed.data as { argv: string[] }).argv;
      preview = await previewRunCommand(project.rootPath, argv);
    } else if (toolName === 'memory_propose') {
      preview = previewMemoryPropose(parsed.data);
    } else if (toolName === 'memory_forget') {
      const id = (parsed.data as { id: string }).id;
      preview = `Forget memory ${id}`;
    } else if (toolName === 'memory_update') {
      const body = parsed.data as { id: string; content?: string; status?: string };
      preview = `Update memory ${body.id}${body.status ? ` → ${body.status}` : ''}${
        body.content ? `\n${body.content}` : ''
      }`;
    } else if (toolName === 'create_branch') {
      preview = previewCreateBranch(parsed.data, project.rootPath);
    } else if (toolName === 'stage_files') {
      preview = await previewStageFiles(parsed.data, project.rootPath);
    } else if (toolName === 'create_commit') {
      preview = previewCreateCommit(parsed.data, project.rootPath);
    } else if (toolName === 'run_tests') {
      preview = await previewRunTests(project.rootPath, parsed.data);
    } else if (toolName === 'start_service') {
      preview = previewStartService(parsed.data, project.rootPath);
    } else if (toolName === 'stop_service') {
      preview = `stop_service ${(parsed.data as { id: string }).id}`;
    } else if (toolName === 'browser_session') {
      preview = previewBrowserSession(parsed.data);
    } else if (toolName === 'open_urls') {
      preview = previewOpenUrls(parsed.data);
    } else if (toolName === 'mongo_query') {
      preview = previewMongoQuery(parsed.data);
    } else if (toolName === 'mongo_schema') {
      preview = previewMongoSchema(parsed.data);
    } else if (toolName === 'cloudwatch_logs') {
      preview = previewCloudwatchLogs(parsed.data);
    }

    const { request, wait } = options.permissions.createRequest({
      sessionId,
      projectId: project.id,
      evaluation,
      ...(preview !== undefined ? { preview } : {}),
    });

    push({ type: 'permission.requested', request });
    const auditReq = store.appendAudit({
      sessionId,
      actor: 'jarvis',
      category: 'permission',
      summary: `Permission requested: ${request.actionSummary}`,
      data: { requestId: request.id, level: request.level },
    });
    push({ type: 'audit.logged', entry: auditReq });

    // Already covered by session receipt → status approved, wait resolves immediately.
    const outcome = await wait;
    push({ type: 'permission.resolved', request: outcome.request });
    if (outcome.receipt) {
      push({ type: 'permission.receipt', receipt: outcome.receipt });
    }

    if (outcome.decision !== 'approve_once' && outcome.decision !== 'approve_session') {
      const result = ToolResultSchema.parse({
        toolCallId: call.id,
        status: 'denied',
        error: `Permission ${outcome.decision}`,
        durationMs: Date.now() - started,
        truncated: false,
      });
      push({ type: 'tool.completed', result });
      return { call, result, events };
    }
  }

  // Force apply (not dry-run) after approval for write_patch.
  let execInput: unknown = parsed.data;
  if (toolName === 'write_patch' && typeof parsed.data === 'object' && parsed.data !== null) {
    execInput = { ...parsed.data, dryRun: false };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), tool.declaration.timeoutMs);

  try {
    const rawOutput = await Promise.race([
      tool.execute(execInput, {
        project,
        sessionId,
        store,
        signal: controller.signal,
        onEvent: (event) => {
          push(event);
        },
        ...(options.harness !== undefined ? { harness: options.harness } : {}),
      }),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => {
          reject(new Error('timeout'));
        });
      }),
    ]);

    const validated = tool.outputSchema.parse(rawOutput);
    const { output, truncated } = truncateOutput(validated, tool.declaration.maxOutputBytes);
    const result = ToolResultSchema.parse({
      toolCallId: call.id,
      status: 'ok',
      output,
      durationMs: Date.now() - started,
      truncated,
    });
    push({ type: 'tool.completed', result });
    const audit = store.appendAudit({
      sessionId,
      actor: 'jarvis',
      category: 'tool',
      summary: `${toolName} ok`,
      data: { toolCallId: call.id, truncated },
    });
    push({ type: 'audit.logged', entry: audit });
    return { call, result, events };
  } catch (err: unknown) {
    const mapped = mapError(err);
    const result = ToolResultSchema.parse({
      toolCallId: call.id,
      status: mapped.status === 'timeout' ? 'timeout' : mapped.status,
      error:
        mapped.status === 'timeout'
          ? `Tool timed out after ${tool.declaration.timeoutMs}ms`
          : mapped.error,
      durationMs: Date.now() - started,
      truncated: false,
    });
    push({ type: 'tool.completed', result });
    const audit = store.appendAudit({
      sessionId,
      actor: 'system',
      category: mapped.security ? 'security' : 'tool',
      summary: mapped.security
        ? `Blocked ${toolName}: ${mapped.error}`
        : `${toolName} ${mapped.status}`,
      data: { toolCallId: call.id, error: mapped.error },
    });
    push({ type: 'audit.logged', entry: audit });
    return { call, result, events };
  } finally {
    clearTimeout(timer);
  }
}

export function listToolDeclarations(): ToolDeclaration[] {
  return [...toolRegistry.values()].map((t) => t.declaration);
}
