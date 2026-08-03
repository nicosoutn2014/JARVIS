import type { CoreStore } from '../store.js';
import { LOBBY_PROJECT_ID } from '../project/lobby.js';
import { opsBriefTool } from '../tools/ops-brief.js';

export interface OpsBriefRitualResult {
  ok: boolean;
  skipped: boolean;
  skipReason?: string;
  /** Factual fallback string (may include a light opener if tool built one). */
  spokenOutline: string;
  boardLines: string[];
  autonomySpoken: string;
  unreadCount?: number;
  offerMailPreview: boolean;
}

/**
 * Run the ops_brief tool without going through the LLM.
 * Soft wake uses this for facts, then narrates warmly via the model.
 */
export async function runOpsBriefRitual(options: {
  store: CoreStore;
  unsolicited: boolean;
  /** Soft wake defaults to refresh so board numbers are not stale/empty. */
  refresh?: boolean;
  signal?: AbortSignal;
}): Promise<OpsBriefRitualResult> {
  const empty = {
    boardLines: [] as string[],
    autonomySpoken: 'Nothing autonomous since last brief.',
    offerMailPreview: false,
  };

  const project = options.store.project;
  if (!project || project.id === LOBBY_PROJECT_ID) {
    return {
      ok: false,
      skipped: true,
      skipReason: 'no_project',
      spokenOutline: 'Mount a project and I will brief you.',
      ...empty,
    };
  }
  if (!options.store.stats) {
    return {
      ok: false,
      skipped: true,
      skipReason: 'no_stats',
      spokenOutline: 'Stats are not available for this project yet.',
      ...empty,
    };
  }

  const session = options.store.ensureSession();
  const out = await opsBriefTool.execute(
    {
      unsolicited: options.unsolicited,
      refresh: options.refresh ?? false,
      emitHud: true,
    },
    {
      project,
      sessionId: session.id,
      store: options.store,
      signal: options.signal ?? AbortSignal.timeout(120_000),
    },
  );

  return {
    ok: out.ok,
    skipped: out.skipped === true,
    ...(out.skipReason !== undefined ? { skipReason: out.skipReason } : {}),
    spokenOutline: out.spokenOutline.trim(),
    boardLines: out.boardLines,
    autonomySpoken: out.autonomySpoken,
    ...(out.unreadCount !== undefined ? { unreadCount: out.unreadCount } : {}),
    offerMailPreview: out.offerMailPreview,
  };
}
