import type { ToolDeclaration } from '@jarvis/contracts';

/** Characters of the original payload replayed on a duplicate hit. */
const REPLAY_CHARS = 500;

/**
 * Pure readers, named explicitly.
 *
 * Inferring this from the declaration does not work: `reversible` means "can be
 * undone", not "has no effect", so `write_patch` and `run_command` are both
 * reversible at level 1. Getting this wrong would silently collapse a repeated
 * write into a no-op, so the list is enumerated and a tool has to be added on
 * purpose.
 */
const DEDUPABLE = new Set([
  'list_files',
  'read_file',
  'read_attachment',
  'search_text',
  'git_status',
  'git_diff',
  'git_log',
  'read_service_logs',
  'brain_query',
  'brain_neighbors',
  'brain_path',
  'brain_search',
  'memory_search',
  'mongo_query',
  'mongo_schema',
  'cloudwatch_logs',
  'stats_snapshot',
  'stats_concept',
  'stats_hud',
  'mail_inbox',
  'session_dossier',
  'find_project',
]);

export function isDedupableTool(declaration: ToolDeclaration): boolean {
  // The level check is belt and braces: nothing needing approval should ever be
  // replayed from cache, even if it is added to the list by mistake.
  return DEDUPABLE.has(declaration.name) && declaration.requiredLevel <= 1;
}

export function dedupableToolNames(declarations: readonly ToolDeclaration[]): Set<string> {
  return new Set(declarations.filter((d) => isDedupableTool(d)).map((d) => d.name));
}

/** Stable key: argument key order must not produce a different identity. */
export function keyFor(name: string, args: unknown): string {
  return `${name}:${stableStringify(args)}`;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(',')}}`;
}

export interface DedupHit {
  round: number;
  /** Message content to feed back instead of re-running the tool. */
  payload: string;
}

export interface ToolDedup {
  /** Previous identical call in this turn, if any. */
  lookup: (name: string, args: unknown) => DedupHit | undefined;
  remember: (name: string, args: unknown, payload: string, round: number) => void;
}

/**
 * Per-turn cache of identical tool calls.
 *
 * A model that calls `mongo_schema list_collections` three times burns three of
 * its rounds and fills the window with the same bytes. Replaying a trimmed copy
 * and naming the earlier round nudges it forward instead.
 */
export function createToolDedup(dedupable: ReadonlySet<string>): ToolDedup {
  const seen = new Map<string, { round: number; payload: string }>();
  return {
    lookup(name, args) {
      if (!dedupable.has(name)) return undefined;
      const found = seen.get(keyFor(name, args));
      if (!found) return undefined;
      return {
        round: found.round,
        payload: JSON.stringify({
          duplicate_of_round: found.round,
          note:
            'You already made this exact call in this turn. The result is unchanged — ' +
            'use it and move on, or call a different tool.',
          result_preview: found.payload.slice(0, REPLAY_CHARS),
        }),
      };
    },
    remember(name, args, payload, round) {
      if (!dedupable.has(name)) return;
      seen.set(keyFor(name, args), { round, payload });
    },
  };
}
