import { randomUUID } from 'node:crypto';
import {
  JarvisJobSchema,
  TaskPlanSchema,
  type JarvisEvent,
  type JarvisJob,
  type Project,
} from '@jarvis/contracts';
import type { AgentDefinition } from '@jarvis/contracts';
import type { ModelProfile } from '@jarvis/contracts';

const VALIDATE_ONLY_BLOCKED = new Set([
  'write_patch',
  'rename_path',
  'create_commit',
  'stage_files',
  'create_branch',
  'run_command',
  'run_tests',
  'start_service',
  'stop_service',
]);

/** Coding validate_only: strip product mutation tools (Tech Lead review path). */
export function maybeValidateOnlyAgent(
  agent: AgentDefinition,
  goal: string,
  context?: string,
): AgentDefinition {
  const blob = `${goal}\n${context ?? ''}`;
  if (agent.id !== 'coding' || !/\bvalidate_only\b/i.test(blob)) return agent;
  return {
    ...agent,
    purpose: 'Validate/polish Spec only — no product code writes.',
    allowedTools: agent.allowedTools.filter((t) => !VALIDATE_ONLY_BLOCKED.has(t)),
  };
}
import type { ModelProvider } from '@jarvis/model-gateway';
import type { PermissionEngine } from '@jarvis/permissions';
import type { CoreStore } from '../store.js';
import { MAX_PARALLEL_JOBS_PER_PROJECT } from './job-limits.js';
import { appendJobLog, makeJobLogEntry } from './log.js';
import { jobCancelledNotice, jobCompletionNotice } from './notify.js';
import { isWriterAgent } from '../agents/load.js';
import { evaluateJobOutcome } from './outcome.js';
import { parseSpecialistResult } from './specialist-result.js';
import { buildJobSummary, excerptHead, looksLikeLeakedToolJson } from './summary.js';
import {
  extractReservedFolderRel,
  verifyFeatRenameIfRequested,
  verifySpecFolderWritten,
} from './verify.js';
import { buildDossierFromJob } from '../dossier/build-from-job.js';
import { extractJobPayload, stringifyJobPayload } from '../dossier/payload.js';
import { appendDossierEntry } from '../dossier/store.js';

export interface JobHarness {
  provider: ModelProvider;
  resolveProfile: (profileId: string) => ModelProfile;
  permissions?: PermissionEngine;
}

export interface StartJobInput {
  agent: AgentDefinition;
  goal: string;
  context?: string;
  project: Project;
  sessionId: string;
  harness: JobHarness;
}

export interface JobRuntime {
  list(): JarvisJob[];
  get(id: string): JarvisJob | undefined;
  /** True when at least one queued/running job exists for the project. */
  hasRunning(projectId: string): boolean;
  /** Count of queued+running jobs for the project. */
  runningCount(projectId: string): number;
  start(input: StartJobInput): JarvisJob;
  /** Cancel one job by id (queued/running only). */
  cancel(jobId: string): JarvisJob | undefined;
  /** Cancel all queued/running jobs for a project. */
  cancelRunning(projectId: string): JarvisJob[];
  clear(): void;
}

function isActive(status: JarvisJob['status']): boolean {
  return status === 'running' || status === 'queued';
}

async function speakNotice(store: CoreStore, text: string): Promise<void> {
  const tts = store.tts;
  if (!tts || text.trim() === '') return;
  try {
    const health = await tts.health();
    if (!health.ok) return;
  } catch {
    return;
  }
  try {
    for await (const _ev of tts.speak({ text }, { forVoice: true })) {
      void _ev;
    }
  } catch {
    // best-effort
  }
}

export function createJobRuntime(store: CoreStore): JobRuntime {
  const jobs = new Map<string, JarvisJob>();
  const aborts = new Map<string, AbortController>();

  /** Soft no-op when the job was cleared (project switch) — never crash the process. */
  const patch = (id: string, update: Partial<JarvisJob>): JarvisJob | undefined => {
    const cur = jobs.get(id);
    if (!cur) return undefined;
    const next = JarvisJobSchema.parse({
      ...cur,
      ...update,
      updatedAt: new Date().toISOString(),
    });
    jobs.set(id, next);
    return next;
  };

  const logLine = (
    id: string,
    kind: 'status' | 'tool' | 'step' | 'warn' | 'error',
    message: string,
  ): JarvisJob | undefined => {
    const cur = jobs.get(id);
    if (!cur) return undefined;
    return patch(id, { log: appendJobLog(cur, makeJobLogEntry(kind, message)) });
  };

  const jobAlive = (id: string): boolean => jobs.has(id);

  const emit = (event: JarvisEvent): void => {
    store.emitEvent(event);
  };

  const runtime: JobRuntime = {
    list() {
      return [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    get(id) {
      return jobs.get(id);
    },
    runningCount(projectId) {
      let n = 0;
      for (const j of jobs.values()) {
        if (j.projectId === projectId && isActive(j.status)) n += 1;
      }
      return n;
    },
    hasRunning(projectId) {
      return runtime.runningCount(projectId) > 0;
    },
    cancel(jobId) {
      const cur = jobs.get(jobId);
      if (!cur) return undefined;
      if (cur.status !== 'queued' && cur.status !== 'running') return cur;
      aborts.get(jobId)?.abort();
      aborts.delete(jobId);
      logLine(jobId, 'warn', 'Cancelled');
      const notice = jobCancelledNotice({
        agentId: cur.agentId,
        language: store.lastVoiceLanguage,
      });
      const next = patch(jobId, {
        status: 'cancelled',
        ok: false,
        summary: 'Cancelled',
        notice,
      });
      if (!next) return undefined;
      emit({
        type: 'agent.completed',
        agentId: cur.agentId,
        ok: false,
        summary: 'Cancelled',
      });
      emit({ type: 'job.failed', job: next });
      store.appendAssistantNotice(notice);
      void speakNotice(store, notice);
      return next;
    },
    cancelRunning(projectId) {
      const cancelled: JarvisJob[] = [];
      for (const [id, j] of jobs) {
        if (j.projectId === projectId && (j.status === 'running' || j.status === 'queued')) {
          const next = runtime.cancel(id);
          if (next) cancelled.push(next);
        }
      }
      return cancelled;
    },
    clear() {
      for (const ac of aborts.values()) ac.abort();
      aborts.clear();
      jobs.clear();
    },
    start(input) {
      for (const j of jobs.values()) {
        if (
          j.projectId === input.project.id &&
          j.agentId === input.agent.id &&
          isActive(j.status)
        ) {
          throw new Error(
            `job_busy: agent ${input.agent.id} is already running for this project`,
          );
        }
      }
      if (runtime.runningCount(input.project.id) >= MAX_PARALLEL_JOBS_PER_PROJECT) {
        throw new Error(
          `job_busy: max ${String(MAX_PARALLEL_JOBS_PER_PROJECT)} parallel jobs for this project`,
        );
      }

      const now = new Date().toISOString();
      const job = JarvisJobSchema.parse({
        id: randomUUID(),
        agentId: input.agent.id,
        goal: input.goal,
        projectId: input.project.id,
        status: 'queued',
        log: [makeJobLogEntry('status', `Queued for ${input.agent.id}`)],
        createdAt: now,
        updatedAt: now,
      });
      jobs.set(job.id, job);
      emit({ type: 'job.queued', job });
      emit({ type: 'agent.delegated', agentId: input.agent.id, goal: input.goal });

      const ac = new AbortController();
      aborts.set(job.id, ac);

      void (async () => {
        try {
        logLine(job.id, 'status', 'Running');
        const started = patch(job.id, { status: 'running' });
        if (!started) return; // cleared while queued
        emit({ type: 'job.started', job: started });

        let assistantText = '';
        const evidence: string[] = [];
        const toolNamesByCall = new Map<string, string>();
        try {
          const profile = input.harness.resolveProfile(input.agent.modelProfileId);
          const plan = TaskPlanSchema.parse({
            goal: input.goal,
            assumptions: input.context ? [input.context] : [],
            steps: [{ id: 'delegate-1', title: 'Execute delegated goal' }],
            selectedAgent: input.agent.id,
            requestedTools: [],
            risk: 'low',
            successCriteria: ['no_tool_errors'],
          });

          // Bail if the user switched projects while we were queued.
          if (store.project?.id !== input.project.id || !jobAlive(job.id)) {
            logLine(job.id, 'warn', 'Project changed before the job started');
            const cancelled = patch(job.id, {
              status: 'cancelled',
              ok: false,
              summary: 'Project changed before the job started',
            });
            if (cancelled) emit({ type: 'job.failed', job: cancelled });
            return;
          }

          const { runAgentExecutor } = await import('../harness/executor.js');
          const agent = maybeValidateOnlyAgent(input.agent, input.goal, input.context);
          const generator = runAgentExecutor({
            agent,
            plan,
            project: input.project,
            sessionId: input.sessionId,
            store,
            provider: input.harness.provider,
            profile,
            signal: ac.signal,
            ...(input.harness.permissions !== undefined
              ? { permissions: input.harness.permissions }
              : {}),
          });

          let modelError: string | undefined;
          let step = await generator.next();
          while (!step.done) {
            const ev = step.value;
            if (ev.type === 'text.delta') assistantText += ev.text;
            if (ev.type === 'error') {
              modelError = `${ev.code}: ${ev.message}`;
              logLine(job.id, 'error', modelError);
            }
            if (ev.type === 'tool.called') {
              toolNamesByCall.set(ev.call.id, ev.call.toolName);
              evidence.push(ev.call.toolName);
              logLine(job.id, 'tool', `→ ${ev.call.toolName}`);
            }
            if (ev.type === 'tool.completed') {
              const name = toolNamesByCall.get(ev.result.toolCallId) ?? 'tool';
              if (ev.result.status === 'ok') {
                logLine(job.id, 'tool', `✓ ${name} (${String(ev.result.durationMs)}ms)`);
              } else {
                const detail = ev.result.error ? `: ${ev.result.error}` : '';
                logLine(job.id, 'warn', `✗ ${name} ${ev.result.status}${detail}`);
              }
            }
            if (ev.type === 'plan.step.started') {
              logLine(job.id, 'step', ev.title);
            }
            if (ev.type === 'plan.step.completed') {
              logLine(
                job.id,
                ev.ok ? 'step' : 'warn',
                `${ev.ok ? '✓' : '✗'} ${ev.title}`,
              );
            }
            if (ev.type === 'permission.requested') {
              logLine(
                job.id,
                'warn',
                `Waiting for approval: ${ev.request.actionSummary}`,
              );
            }
            if (ev.type === 'permission.resolved') {
              logLine(
                job.id,
                'status',
                `Permission ${ev.request.status}: ${ev.request.actionSummary}`,
              );
            }
            if (
              ev.type === 'tool.called' ||
              ev.type === 'tool.completed' ||
              ev.type === 'audit.logged' ||
              ev.type === 'permission.requested' ||
              ev.type === 'permission.resolved' ||
              ev.type === 'permission.receipt' ||
              ev.type === 'plan.step.started' ||
              ev.type === 'plan.step.completed' ||
              ev.type === 'brain.node.read'
            ) {
              emit(ev);
            }
            step = await generator.next();
          }

          const exec = step.value;
          if (exec.modelError) modelError = exec.modelError;
          if (exec.maxStepsHit) {
            logLine(
              job.id,
              'warn',
              `max_steps: Agent stopped after ${String(input.agent.maxSteps)} steps`,
            );
          }
          const specialistResult = parseSpecialistResult(assistantText);
          if (specialistResult) {
            logLine(
              job.id,
              'status',
              `result: status=${specialistResult.status} artifacts=${String(specialistResult.artifacts.length)}`,
            );
          } else {
            logLine(job.id, 'warn', 'result: no structured SpecialistResult JSON in final text');
          }

          // Writers only: filesystem / mutation post-checks.
          let verify: { ok: boolean; detail: string } | undefined;
          if (isWriterAgent(input.agent.id)) {
            if (input.agent.id === 'spec') {
              const folderRel =
                extractReservedFolderRel(input.context) ??
                specialistResult?.artifacts.find((a) => a.includes('specs/features/'));
              if (folderRel) {
                const rel = folderRel.replace(/\/$/, '');
                verify = await verifySpecFolderWritten({
                  rootPath: input.project.rootPath,
                  folderRel: rel,
                });
                logLine(job.id, verify.ok ? 'status' : 'warn', `verify: ${verify.detail}`);
              }
            } else if (input.agent.id === 'coding') {
              const renameCheck = await verifyFeatRenameIfRequested({
                rootPath: input.project.rootPath,
                goal: input.goal,
                ...(input.context !== undefined ? { context: input.context } : {}),
              });
              if (renameCheck) {
                verify = renameCheck;
                logLine(job.id, verify.ok ? 'status' : 'warn', `verify: ${verify.detail}`);
              }
            }
          }

          const outcome = evaluateJobOutcome({
            agentId: input.agent.id,
            isWriter: isWriterAgent(input.agent.id),
            cancelled: exec.cancelled,
            toolErrors: exec.toolErrors,
            maxStepsHit: exec.maxStepsHit,
            ...(modelError !== undefined ? { modelError } : {}),
            assistantText,
            toolResults: exec.toolResults,
            evidenceToolCalls: evidence.length,
            ...(specialistResult !== undefined ? { result: specialistResult } : {}),
            ...(verify !== undefined ? { verify } : {}),
          });
          const ok = outcome.ok;
          const empty =
            assistantText.trim() === '' && exec.toolResults.length === 0 && evidence.length === 0;
          const summary = !ok
            ? excerptHead(outcome.reason ?? 'Specialist failed.', 400)
            : (outcome.summary ??
              buildJobSummary({
                agentId: input.agent.id,
                ok: true,
                cancelled: false,
                maxStepsHit: false,
                maxSteps: input.agent.maxSteps,
                toolErrors: [],
                wroteSomething: outcome.wroteSomething,
                empty,
                assistantText: looksLikeLeakedToolJson(assistantText) ? '' : assistantText,
                toolResultCount: exec.toolResults.length,
              }));
          const noticeSummary =
            ok && verify?.ok && !outcome.summary
              ? `${verify.detail}${summary ? ` ${summary}` : ''}`
              : summary;
          const notice = jobCompletionNotice({
            agentId: input.agent.id,
            ok,
            summary: noticeSummary,
          });
          // Project switch calls jobs.clear() — abandon quietly, do not crash core.
          if (!jobAlive(job.id)) return;

          logLine(job.id, ok ? 'status' : 'error', ok ? 'Finished' : `Failed: ${excerptHead(summary, 160)}`);
          const done = patch(job.id, {
            status: ok ? 'done' : 'failed',
            ok,
            summary: noticeSummary,
            notice,
          });
          if (!done) return;

          emit({
            type: 'agent.completed',
            agentId: input.agent.id,
            ok,
            // Stats board briefs need more than 240 chars; other agents stay tight.
            summary: excerptHead(noticeSummary, input.agent.id === 'stats' ? 720 : 240),
          });
          emit({ type: ok ? 'job.completed' : 'job.failed', job: done });

          // Stats brief → floating HUD cards (windows are calendar, not since_brief).
          if (ok && input.agent.id === 'stats') {
            try {
              store.stats?.markBriefed();
              store.stats?.emitBriefHud();
            } catch {
              // non-fatal
            }
          }

          // Durable specialist dossier — rich facts for Jarvis reuse without re-delegate.
          if (ok) {
            const payload = extractJobPayload({
              assistantText,
              ...(specialistResult !== undefined ? { specialistResult } : {}),
              toolResults: exec.toolResults,
            });
            try {
              const statsView =
                input.agent.id === 'stats' ? store.stats?.getView() : undefined;
              const dossier = buildDossierFromJob({
                agentId: input.agent.id,
                jobId: job.id,
                goal: input.goal,
                summary: noticeSummary,
                ...(specialistResult !== undefined ? { specialistResult } : {}),
                ...(statsView !== undefined ? { statsView } : {}),
                ...(payload !== undefined ? { payload } : {}),
              });
              await appendDossierEntry(input.project.rootPath, dossier);
            } catch {
              // non-fatal
            }
            try {
              const {
                appendAgentEntry,
                appendJarvisEntry,
                buildDelegateResultEntry,
              } = await import('../session-wm/memory.js');
              const bodyParts = [
                noticeSummary,
                ...(payload !== undefined
                  ? [`OUTPUT:\n${stringifyJobPayload(payload)}`]
                  : []),
                ...(specialistResult?.artifacts ?? []).slice(0, 8),
                ...(specialistResult?.sources ?? []).slice(0, 8),
              ];
              const { agent: agentEntry, jarvisMirror } = buildDelegateResultEntry({
                agentId: input.agent.id,
                goal: input.goal,
                summary: noticeSummary,
                body: bodyParts.join('\n'),
                jobId: job.id,
              });
              store.updateSessionWorkingMemory((wm) => {
                let next = appendAgentEntry(wm, input.agent.id, agentEntry);
                next = appendJarvisEntry(next, jarvisMirror);
                return next;
              });
            } catch {
              // non-fatal
            }
          }

          store.appendAssistantNotice(notice);
          void speakNotice(store, notice);
        } catch (err: unknown) {
          if (!jobAlive(job.id)) return;
          const message = err instanceof Error ? err.message : 'job_failed';
          logLine(job.id, 'error', message);
          const notice = jobCompletionNotice({
            agentId: input.agent.id,
            ok: false,
            summary: message,
          });
          const failed = patch(job.id, {
            status: 'failed',
            ok: false,
            summary: excerptHead(message, 400),
            notice,
          });
          if (!failed) return;
          emit({
            type: 'agent.completed',
            agentId: input.agent.id,
            ok: false,
            summary: excerptHead(message, 240),
          });
          emit({ type: 'job.failed', job: failed });
          store.appendAssistantNotice(notice);
          void speakNotice(store, notice);
        } finally {
          aborts.delete(job.id);
        }
        } catch (err: unknown) {
          // Last resort — never let a job take down the HTTP/voice process.
          console.error('[jobs] unhandled job error', job.id, err);
        }
      })();

      return job;
    },
  };

  return runtime;
}
