import type { BackgroundJob, Project } from '@jarvis/contracts';
import type { CoreStore } from '../store.js';
import { runStatsCollect } from './collect.js';
import type { StatsStore } from './store.js';

export const STATS_COLLECT_INTERVAL_MS = 2 * 60 * 60 * 1000;

export interface StatsScheduler {
  /** Call after project mount (or when project changes). */
  onProjectMounted(project: Project, statsStore: StatsStore): void;
  onProjectCleared(): void;
  collectNow(): Promise<void>;
  /** Background-job view for the stats collector. */
  getBackgroundJob(): BackgroundJob;
  shutdown(): void;
}

export function createStatsScheduler(store: CoreStore): StatsScheduler {
  let timer: ReturnType<typeof setInterval> | undefined;
  let current: { project: Project; statsStore: StatsStore } | undefined;
  let running: Promise<void> | undefined;
  let ac: AbortController | undefined;
  let lastRunAt: string | null = null;
  let lastOk: boolean | null = null;
  let lastDetail: string | undefined;
  let nextRunAt: string | null = null;

  const clearTimer = (): void => {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  const scheduleNext = (): void => {
    if (!current) {
      nextRunAt = null;
      return;
    }
    nextRunAt = new Date(Date.now() + STATS_COLLECT_INTERVAL_MS).toISOString();
  };

  const collect = async (): Promise<void> => {
    if (!current) return;
    if (running) return;
    ac?.abort();
    ac = new AbortController();
    const { project, statsStore } = current;
    store.emitEvent({ type: 'stats.collect.started', projectId: project.id });
    running = (async () => {
      try {
        const result = await runStatsCollect({
          projectRoot: project.rootPath,
          store: statsStore,
          signal: ac!.signal,
        });
        lastRunAt = result.view.collectedAt;
        lastOk = result.view.ok;
        lastDetail = result.view.ok
          ? `${String(result.view.metrics.length)} metrics`
          : (result.view.errors[0] ?? 'collect finished with errors');
        store.emitEvent({
          type: 'stats.collected',
          projectId: project.id,
          collectedAt: result.view.collectedAt,
          ok: result.view.ok,
          metricCount: result.view.metrics.length,
        });
        store.appendAudit({
          ...(store.session?.id !== undefined ? { sessionId: store.session.id } : {}),
          actor: 'system',
          category: 'tool',
          summary: `Stats collected (${String(result.view.metrics.length)} metrics)`,
          data: { ok: result.view.ok, errors: result.view.errors },
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'stats_collect_failed';
        lastRunAt = new Date().toISOString();
        lastOk = false;
        lastDetail = message;
        store.appendAudit({
          ...(store.session?.id !== undefined ? { sessionId: store.session.id } : {}),
          actor: 'system',
          category: 'tool',
          summary: `Stats collect failed: ${message}`,
        });
      } finally {
        running = undefined;
        scheduleNext();
      }
    })();
    await running;
  };

  return {
    onProjectMounted(project, statsStore) {
      clearTimer();
      ac?.abort();
      current = { project, statsStore };
      // Seed last run from SQLite if present.
      const latest = statsStore.latestSnapshot();
      if (latest) {
        lastRunAt = latest.collectedAt;
        lastOk = latest.ok;
        lastDetail = latest.ok
          ? `${String(latest.metrics.length)} metrics`
          : (latest.error ?? 'previous run had errors');
      } else {
        lastRunAt = null;
        lastOk = null;
        lastDetail = undefined;
      }
      void collect();
      timer = setInterval(() => {
        void collect();
      }, STATS_COLLECT_INTERVAL_MS);
      if (typeof timer === 'object' && 'unref' in timer) {
        timer.unref();
      }
      scheduleNext();
    },
    onProjectCleared() {
      clearTimer();
      ac?.abort();
      current = undefined;
      nextRunAt = null;
    },
    async collectNow() {
      await collect();
    },
    getBackgroundJob() {
      const isRunning = running !== undefined;
      const status = isRunning ? 'running' : lastOk === false ? 'error' : 'idle';
      return {
        id: 'stats.collect',
        label: 'Stats collectors',
        status,
        lastRunAt,
        lastOk,
        nextRunAt: current ? nextRunAt : null,
        intervalMs: STATS_COLLECT_INTERVAL_MS,
        ...(lastDetail !== undefined ? { detail: lastDetail } : {}),
      };
    },
    shutdown() {
      clearTimer();
      ac?.abort();
      current = undefined;
      nextRunAt = null;
    },
  };
}
