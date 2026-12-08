import type { Project } from '@jarvis/contracts';
import { startBrainAutoMount, type AutoMountState } from '../brain/auto-mount.js';
import type { CoreStore } from '../store.js';
import type { TtsRuntime } from '../tts/runtime.js';
import {
  loadProjectPlaybook,
  playbookSummary,
  projectReadyCue,
  upsertPlaybookMemory,
  type PlaybookDigest,
  type PlaybookSummary,
} from './playbook.js';
import { pinJarvisProjectConfig, specsFeaturesDirExists } from './project-config.js';

export interface FinalizeProjectMountResult {
  brain: AutoMountState;
  playbook: PlaybookDigest;
  summary: PlaybookSummary;
  /** Cue text (desktop can speak via HTTP when mic/WS is off). */
  readyCue: string;
}

export interface FinalizeProjectMountOptions {
  /** When set, speak the ready cue (fire-and-forget; never fails the mount). */
  tts?: TtsRuntime;
  /** Override language for the ready cue (defaults to store.lastVoiceLanguage). */
  cueLanguage?: 'es' | 'en';
  speakCue?: boolean;
}

/**
 * Post-select work shared by POST /v1/project and the select_project tool:
 * brain auto-mount, playbook load (+ memory cache), hot digest on the store,
 * optional TTS ready cue.
 */
export async function finalizeProjectMount(
  store: CoreStore,
  project: Project,
  options: FinalizeProjectMountOptions = {},
): Promise<FinalizeProjectMountResult> {
  const brain = await startBrainAutoMount(store, project);
  await store.memory?.ensureProject(project.rootPath);

  const memoryStore = store.memory?.project;
  let playbook = await loadProjectPlaybook(project.rootPath, memoryStore);

  if (memoryStore) {
    try {
      await upsertPlaybookMemory(memoryStore, project.rootPath, playbook);
      // After a build, re-label stays 'built'; hits already 'hit'.
    } catch {
      // Memory must never block mount.
    }
  }

  store.setPlaybook(playbook);

  try {
    await pinObservedProjectFacts(project.rootPath, brain, store);
  } catch {
    // Pinning must never block mount.
  }

  // Stats collectors: open project DB + run first collect + 2h schedule.
  if (store.stats) {
    void store.stats.ensureProject(project).catch(() => undefined);
  }
  // Autonomy ledger + Sentry classify tick.
  if (store.autonomy) {
    void store.autonomy.ensureProject(project).catch(() => undefined);
  }

  // Jarvis always speaks English, even when the user mounted via Spanish voice.
  const readyCue = projectReadyCue(options.cueLanguage ?? 'en');
  const speak = options.speakCue !== false;
  const tts = options.tts ?? store.tts;
  // Speak on the TTS bus when mic/WS is up. Desktop also gets `readyCue` and
  // can play via POST /v1/tts/speak when the voice socket is not connected.
  if (speak && tts) {
    void speakReadyCue(tts, readyCue).catch(() => undefined);
  }

  return {
    brain,
    playbook,
    summary: playbookSummary(playbook),
    readyCue,
  };
}

async function pinObservedProjectFacts(
  projectRoot: string,
  brain: AutoMountState,
  store: CoreStore,
): Promise<void> {
  const pin: { brainPath?: string; sdd?: true } = {};
  if (brain.status === 'indexing' || brain.status === 'ready') {
    pin.brainPath = brain.brainPath;
  }
  if (await specsFeaturesDirExists(projectRoot)) {
    pin.sdd = true;
  }
  if (pin.brainPath === undefined && pin.sdd === undefined) return;

  const result = await pinJarvisProjectConfig(projectRoot, pin);
  if (!result.wrote) return;
  store.appendAudit({
    ...(store.session ? { sessionId: store.session.id } : {}),
    actor: 'system',
    category: 'project',
    summary: `Pinned .jarvis/project.json (${result.added.join(', ')})`,
    data: { added: result.added },
  });
}

async function speakReadyCue(tts: TtsRuntime, text: string): Promise<void> {
  try {
    const health = await tts.health();
    if (!health.ok) return;
  } catch {
    return;
  }
  try {
    for await (const _ev of tts.speak({ text }, { forVoice: true })) {
      // drain stream so PCM events reach subscribers
    }
  } catch {
    // ignore
  }
}
