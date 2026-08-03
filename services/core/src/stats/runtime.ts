import type { BackgroundJob, Project, StatsCard, StatsSnapshotView } from '@jarvis/contracts';
import type { CoreStore } from '../store.js';
import { loadProjectStatsConfig, redactedStatsCatalog, type ProjectStatsConfig } from './config.js';
import { viewFromStore } from './collect.js';
import { createStatsScheduler, type StatsScheduler } from './scheduler.js';
import { StatsStore } from './store.js';

const CARD_STAGGER_MS = 550;

export interface StatsRuntime {
  store: StatsStore | undefined;
  config: ProjectStatsConfig | undefined;
  catalogText: string;
  scheduler: StatsScheduler;
  ensureProject(project: Project): Promise<void>;
  clearProject(): void;
  getView(): StatsSnapshotView | undefined;
  markBriefed(): StatsSnapshotView | undefined;
  /** Clear HUD then emit default brief cards (staggered). */
  emitBriefHud(): StatsSnapshotView | undefined;
  /** Additive staggered card emit (no clear). */
  emitHudCards(cards: StatsCard[], focusCardId?: string): void;
  emitHudFocus(cardId: string): void;
  emitHudClear(): void;
  collectNow(): Promise<void>;
  /** Scheduled / background work (stats collectors today). */
  listBackgroundJobs(): BackgroundJob[];
  shutdown(): void;
}

async function staggerCards(
  core: CoreStore,
  cards: StatsCard[],
  focusCardId?: string,
): Promise<void> {
  for (const card of cards) {
    core.emitEvent({ type: 'stats.card', card });
    await new Promise((r) => setTimeout(r, CARD_STAGGER_MS));
  }
  if (focusCardId) {
    core.emitEvent({ type: 'stats.hud.focus', cardId: focusCardId });
  }
}

export function createStatsRuntime(core: CoreStore): StatsRuntime {
  const scheduler = createStatsScheduler(core);
  let statsStore: StatsStore | undefined;
  let config: ProjectStatsConfig | undefined;

  const runtime: StatsRuntime = {
    get store() {
      return statsStore;
    },
    get config() {
      return config;
    },
    get catalogText() {
      return redactedStatsCatalog(config);
    },
    scheduler,
    async ensureProject(project) {
      if (statsStore) {
        try {
          statsStore.close();
        } catch {
          /* ignore */
        }
        statsStore = undefined;
      }
      config = await loadProjectStatsConfig(project.rootPath);
      statsStore = await StatsStore.openProject(project.rootPath);
      scheduler.onProjectMounted(project, statsStore);
    },
    clearProject() {
      scheduler.onProjectCleared();
      try {
        statsStore?.close();
      } catch {
        /* ignore */
      }
      statsStore = undefined;
      config = undefined;
    },
    getView() {
      if (!statsStore) return undefined;
      return viewFromStore(statsStore);
    },
    markBriefed() {
      if (!statsStore) return undefined;
      statsStore.markBriefed();
      return viewFromStore(statsStore);
    },
    emitBriefHud() {
      if (!statsStore) return undefined;
      const latest = statsStore.latestSnapshot();
      if (!latest) return undefined;
      const view = viewFromStore(statsStore)!;
      const cards = view.cards;
      core.emitEvent({ type: 'stats.hud.clear' });
      core.emitEvent({ type: 'stats.brief', snapshot: view });
      void staggerCards(core, cards);
      return view;
    },
    emitHudCards(cards, focusCardId) {
      void staggerCards(core, cards, focusCardId);
    },
    emitHudFocus(cardId) {
      core.emitEvent({ type: 'stats.hud.focus', cardId });
    },
    emitHudClear() {
      core.emitEvent({ type: 'stats.hud.clear' });
    },
    async collectNow() {
      await scheduler.collectNow();
    },
    listBackgroundJobs() {
      return [scheduler.getBackgroundJob()];
    },
    shutdown() {
      runtime.clearProject();
      scheduler.shutdown();
    },
  };

  return runtime;
}
