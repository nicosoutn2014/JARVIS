import type { AutonomyEntry, BackgroundJob, Project } from '@jarvis/contracts';
import type { CoreStore } from '../store.js';
import { loadProjectStatsConfig, type AutonomyConfig, type ProjectStatsConfig } from '../stats/config.js';
import { AutonomyStore } from './store.js';
import { createAutonomyScheduler, type AutonomyScheduler } from './scheduler.js';
import { canUnsolicitedBrief, localClockParts } from './quiet-hours.js';

export interface AutonomyRuntime {
  store: AutonomyStore | undefined;
  config: AutonomyConfig | undefined;
  statsConfig: ProjectStatsConfig | undefined;
  scheduler: AutonomyScheduler;
  ensureProject(project: Project): Promise<void>;
  clearProject(): void;
  listUnbriefed(): AutonomyEntry[];
  markBriefed(ids?: string[]): Promise<number>;
  emitHud(lines: string[], title?: string): void;
  clearHud(): void;
  canUnsolicitedBriefNow(): boolean;
  noteUnsolicitedBrief(): Promise<void>;
  /** Morning briefAt window — next soft wake runs ops_brief. */
  markScheduledBriefDue(): void;
  tickNow(): Promise<void>;
  listBackgroundJobs(): BackgroundJob[];
  shutdown(): void;
}

export function createAutonomyRuntime(core: CoreStore): AutonomyRuntime {
  const scheduler = createAutonomyScheduler(core);
  let autoStore: AutonomyStore | undefined;
  let statsConfig: ProjectStatsConfig | undefined;
  /** Set once per day at briefAt — next soft wake delivers without chat spam. */
  let scheduledBriefDue = false;

  const runtime: AutonomyRuntime = {
    get store() {
      return autoStore;
    },
    get config() {
      return statsConfig?.autonomy;
    },
    get statsConfig() {
      return statsConfig;
    },
    scheduler,
    async ensureProject(project) {
      autoStore = await AutonomyStore.openProject(project.rootPath);
      statsConfig = await loadProjectStatsConfig(project.rootPath);
      scheduler.onProjectMounted(project, autoStore, statsConfig);
    },
    clearProject() {
      scheduler.onProjectCleared();
      autoStore = undefined;
      statsConfig = undefined;
      scheduledBriefDue = false;
    },
    listUnbriefed() {
      return autoStore?.listUnbriefed() ?? [];
    },
    async markBriefed(ids) {
      if (!autoStore) return 0;
      return autoStore.markBriefed(ids);
    },
    emitHud(lines, title = 'While you were away') {
      const capped = lines.filter((l) => l.trim()).slice(0, 5);
      if (capped.length === 0) {
        core.emitEvent({ type: 'autonomy.hud.clear' });
        return;
      }
      core.emitEvent({
        type: 'autonomy.hud',
        hud: {
          title,
          lines: capped,
          createdAt: new Date().toISOString(),
        },
      });
    },
    clearHud() {
      core.emitEvent({ type: 'autonomy.hud.clear' });
    },
    canUnsolicitedBriefNow() {
      if (!autoStore || !statsConfig) return false;
      const autonomy = statsConfig.autonomy;
      if (!autonomy.enabled) return false;
      if (scheduledBriefDue) return true;
      const unbriefed = autoStore.listUnbriefed();
      const hasP0 = unbriefed.some((e) => e.refs.severity === 'P0' || e.kind === 'spec.fix');
      return canUnsolicitedBrief({
        lastUnsolicitedBriefAt: autoStore.lastUnsolicitedBriefAt,
        maxHours: autonomy.unsolicitedBriefMaxPerHours,
        hasP0Unbriefed: hasP0,
      });
    },
    async noteUnsolicitedBrief() {
      scheduledBriefDue = false;
      await autoStore?.setLastUnsolicitedBriefAt(new Date().toISOString());
    },
    markScheduledBriefDue() {
      scheduledBriefDue = true;
    },
    async tickNow() {
      await scheduler.tickNow();
    },
    listBackgroundJobs() {
      return [scheduler.getBackgroundJob()];
    },
    shutdown() {
      scheduler.shutdown();
    },
  };

  return runtime;
}

export { localClockParts };
