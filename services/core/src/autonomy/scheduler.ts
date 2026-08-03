import type { BackgroundJob, Project } from '@jarvis/contracts';
import type { CoreStore } from '../store.js';
import type { ProjectStatsConfig } from '../stats/config.js';
import type { AutonomyStore } from './store.js';
import { runAutonomyTick } from './tick.js';
import { localClockParts } from './quiet-hours.js';

export interface AutonomyScheduler {
  onProjectMounted(
    project: Project,
    store: AutonomyStore,
    config: ProjectStatsConfig | undefined,
  ): void;
  onProjectCleared(): void;
  tickNow(): Promise<void>;
  getBackgroundJob(): BackgroundJob;
  /** Phase C: set handler for P0 escalate (Spec delegate). */
  setP0Handler(handler: ((issueId: string, shortId: string, title: string) => Promise<void>) | undefined): void;
  shutdown(): void;
}

export function createAutonomyScheduler(core: CoreStore): AutonomyScheduler {
  let timer: ReturnType<typeof setInterval> | undefined;
  let briefTimer: ReturnType<typeof setInterval> | undefined;
  let current:
    | { project: Project; store: AutonomyStore; config: ProjectStatsConfig }
    | undefined;
  let running: Promise<void> | undefined;
  let ac: AbortController | undefined;
  let onP0:
    | ((issueId: string, shortId: string, title: string) => Promise<void>)
    | undefined;
  let lastRunAt: string | null = null;
  let lastOk: boolean | null = null;
  let lastDetail: string | undefined;
  let nextRunAt: string | null = null;

  const clearTimers = (): void => {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
    if (briefTimer !== undefined) {
      clearInterval(briefTimer);
      briefTimer = undefined;
    }
  };

  const intervalMs = (): number => {
    const mins = Math.max(15, current?.config.autonomy.intervalMinutes ?? 60);
    return mins * 60 * 1000;
  };

  const scheduleNext = (): void => {
    if (!current) {
      nextRunAt = null;
      return;
    }
    nextRunAt = new Date(Date.now() + intervalMs()).toISOString();
  };

  const tick = async (): Promise<void> => {
    if (!current) return;
    if (running) return;
    ac?.abort();
    ac = new AbortController();
    const { project, store, config } = current;
    running = (async () => {
      try {
        const result = await runAutonomyTick({
          project,
          config,
          store,
          signal: ac!.signal,
          ...(onP0
            ? {
                onP0: async (item: {
                  issue: { id: string; shortId: string; title: string };
                }) => {
                  await onP0!(item.issue.id, item.issue.shortId, item.issue.title);
                },
              }
            : {}),
        });
        lastRunAt = new Date().toISOString();
        lastOk = true;
        if (result.skippedReason) {
          lastDetail = `skipped: ${result.skippedReason}`;
        } else {
          const parts = [
            `classified=${String(result.classified)}`,
            result.proposedResolve > 0 ? `proposed=${String(result.proposedResolve)}` : '',
            result.resolved > 0 ? `resolved=${String(result.resolved)}` : '',
            result.p0 > 0 ? `p0=${String(result.p0)}` : '',
            config.autonomy.dryRun ? 'dry-run' : '',
          ].filter(Boolean);
          lastDetail = parts.join(' · ') || 'ok';
        }
        if (result.ledgerWrote > 0) {
          core.appendAudit({
            ...(core.session?.id !== undefined ? { sessionId: core.session.id } : {}),
            actor: 'system',
            category: 'tool',
            summary: `Autonomy tick: ${lastDetail}`,
            data: result,
          });
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'autonomy_tick_failed';
        lastRunAt = new Date().toISOString();
        lastOk = false;
        lastDetail = message;
        console.error('[autonomy] tick failed', message);
      } finally {
        running = undefined;
        scheduleNext();
      }
    })();
    await running;
  };

  /**
   * Morning briefAt window: record the calendar day only.
   * Do not auto-speak or dump a [System] hint — user asks for the brief.
   */
  const maybeScheduleBrief = (): void => {
    if (!current) return;
    const autonomy = current.config.autonomy;
    if (!autonomy.enabled) return;
    const clock = localClockParts(current.config.timezone);
    if (clock.hm < autonomy.briefAt) return;
    if (current.store.lastScheduledBriefDate === clock.ymd) return;
    void current.store.setLastScheduledBriefDate(clock.ymd);
  };

  return {
    onProjectMounted(project, store, config) {
      clearTimers();
      if (!config) {
        current = undefined;
        nextRunAt = null;
        return;
      }
      current = { project, store, config };
      lastRunAt = null;
      lastOk = null;
      lastDetail = config.autonomy.enabled
        ? config.autonomy.dryRun
          ? 'idle · dry-run'
          : 'idle'
        : 'disabled';
      const ms = intervalMs();
      timer = setInterval(() => {
        void tick();
      }, ms);
      if (typeof timer === 'object' && 'unref' in timer) timer.unref();
      briefTimer = setInterval(() => {
        maybeScheduleBrief();
      }, 60 * 1000);
      if (typeof briefTimer === 'object' && 'unref' in briefTimer) briefTimer.unref();
      scheduleNext();
      setTimeout(() => {
        void tick();
      }, 8_000);
    },
    onProjectCleared() {
      clearTimers();
      ac?.abort();
      current = undefined;
      nextRunAt = null;
    },
    async tickNow() {
      await tick();
    },
    getBackgroundJob() {
      const isRunning = running !== undefined;
      const status = isRunning ? 'running' : lastOk === false ? 'error' : 'idle';
      const enabled = current?.config.autonomy.enabled !== false;
      const highlights = current?.store.highlightLines(5) ?? [];
      return {
        id: 'autonomy.sentry',
        label: 'Sentry autonomy',
        status: enabled ? status : 'idle',
        lastRunAt,
        lastOk,
        nextRunAt: current && enabled ? nextRunAt : null,
        intervalMs: intervalMs(),
        detail: !enabled
          ? 'disabled in stats.json'
          : (lastDetail ?? 'idle'),
        ...(highlights.length > 0 ? { highlights } : {}),
      };
    },
    setP0Handler(handler) {
      onP0 = handler;
    },
    shutdown() {
      clearTimers();
      ac?.abort();
      current = undefined;
      nextRunAt = null;
    },
  };
}
