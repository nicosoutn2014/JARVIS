/**
 * Auto-approval gates that skip the permission UI for safe, expected work:
 * - Ops dig-ins (Jarvis/Stats read-only Mongo + CloudWatch)
 * - Jarvis/Stats saving Result panels under proposals / design-outputs
 * - Writer specialists mutating specs/** (async jobs would hang otherwise)
 * - Stats collect for the stats agent
 */

export function normalizeProjectRelPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

export function isSpecsWritePath(path: string): boolean {
  const p = normalizeProjectRelPath(path);
  return p === 'specs' || p.startsWith('specs/');
}

/**
 * Result-panel / proposal artifact saves.
 * Allowed under:
 * - any `design-outputs/` folder, or
 * - `specs/proposals/**` / `docs/proposals/**` (e.g. experiences/, design-outputs/)
 */
export function isDesignOutputsWritePath(path: string): boolean {
  const p = normalizeProjectRelPath(path);
  if (p === '' || p.includes('..')) return false;
  if (!/\.(md|mmd|html|htm|json)$/i.test(p)) return false;
  if (/(^|\/)design-outputs\//.test(p)) return true;
  if (p.startsWith('specs/proposals/') || p.startsWith('docs/proposals/')) return true;
  return false;
}

/** Allowlisted run_command argv vectors for the spec agent (brain sync). */
export function isSpecAllowlistedCommand(argv: readonly string[]): boolean {
  if (argv.length === 0) return false;
  const joined = argv.map((a) => a.trim()).filter((a) => a !== '');
  if (joined.length === 1 && joined[0] === './brain/_generators/sync_brain.sh') {
    return true;
  }
  if (
    joined.length >= 2 &&
    joined[0] === 'python3' &&
    normalizeProjectRelPath(joined[1]!) === 'brain/_generators/generate_feature_notes.py'
  ) {
    return true;
  }
  if (
    joined.length >= 2 &&
    joined[0] === 'bash' &&
    normalizeProjectRelPath(joined[1]!) === 'brain/_generators/sync_brain.sh'
  ) {
    return true;
  }
  return false;
}

export type SpecAutoApproveDecision =
  | { kind: 'auto_approve'; reason: string }
  | { kind: 'deny'; reason: string }
  | { kind: 'pass' };

const WRITER_AGENTS = new Set(['spec', 'coding', 'documentation']);
const OPS_DIGIN_AGENTS = new Set(['jarvis', 'stats']);
const OPS_DIGIN_TOOLS = new Set(['mongo_query', 'mongo_schema', 'cloudwatch_logs']);

function readStringField(input: unknown, field: string): string {
  if (typeof input !== 'object' || input === null || !(field in input)) return '';
  const v = Reflect.get(input, field);
  return typeof v === 'string' ? v : '';
}

export function evaluateSpecAutoApprove(
  agentId: string | undefined,
  toolName: string,
  input: unknown,
): SpecAutoApproveDecision {
  if (!agentId) return { kind: 'pass' };

  // Read-only ops dig-ins: user already configured project secrets / AWS.
  // Skip the modal so companion dig-ins stay conversational.
  if (OPS_DIGIN_AGENTS.has(agentId) && OPS_DIGIN_TOOLS.has(toolName)) {
    return { kind: 'auto_approve', reason: 'ops_dig_in_read' };
  }

  // Stats collectors are core-owned; skip UI so async jobs do not hang.
  if (agentId === 'stats' && toolName === 'stats_collect') {
    return { kind: 'auto_approve', reason: 'stats_collect' };
  }

  // Open researched public pages in the user's default browser.
  // Async `web` jobs would hang on the permission modal otherwise.
  if ((agentId === 'jarvis' || agentId === 'web') && toolName === 'open_urls') {
    const urls =
      typeof input === 'object' &&
      input !== null &&
      'urls' in input &&
      Array.isArray(Reflect.get(input, 'urls'))
        ? (Reflect.get(input, 'urls') as unknown[]).filter(
            (u): u is string => typeof u === 'string',
          )
        : [];
    if (
      urls.length > 0 &&
      urls.length <= 3 &&
      urls.every((u) => /^https:\/\//i.test(u) && !/@(localhost|127\.|10\.|192\.168\.)/i.test(u))
    ) {
      return { kind: 'auto_approve', reason: 'open_public_urls' };
    }
    return {
      kind: 'deny',
      reason: 'open_urls requires 1–3 https:// public URLs (no credentials / private hosts)',
    };
  }

  // Companion proposal artifacts → sticky specs/proposals/YYYY-MM-DD-name/.
  // Path is optional (tool picks the folder); explicit path must stay sandboxed.
  if (OPS_DIGIN_AGENTS.has(agentId) && toolName === 'save_result_panel') {
    const path = readStringField(input, 'path');
    if (path && !isDesignOutputsWritePath(path)) {
      return {
        kind: 'deny',
        reason:
          'save_result_panel path must be under specs/proposals/, docs/proposals/, or design-outputs/ (.md|.mmd|.html|.json)',
      };
    }
    return { kind: 'auto_approve', reason: 'proposal_artifact_save' };
  }

  if (!WRITER_AGENTS.has(agentId)) return { kind: 'pass' };

  // Folder/file renames under specs/** — no UI (async jobs would hang otherwise).
  if (toolName === 'rename_path') {
    const from = readStringField(input, 'from');
    const to = readStringField(input, 'to');
    if (!from || !to) {
      return { kind: 'deny', reason: 'rename_path requires from and to' };
    }
    if (isSpecsWritePath(from) && isSpecsWritePath(to)) {
      return { kind: 'auto_approve', reason: 'writer_specs_rename' };
    }
    if (agentId === 'spec') {
      return {
        kind: 'deny',
        reason: 'spec agent may only rename under specs/**',
      };
    }
    return { kind: 'pass' };
  }

  if (toolName === 'write_patch') {
    const path = readStringField(input, 'path');
    if (!path) {
      return agentId === 'spec'
        ? { kind: 'deny', reason: 'spec agent write_patch requires a path' }
        : { kind: 'pass' };
    }
    if (isSpecsWritePath(path)) {
      return { kind: 'auto_approve', reason: 'writer_specs' };
    }
    if (agentId === 'spec') {
      return {
        kind: 'deny',
        reason: `spec agent may only write under specs/** (got ${normalizeProjectRelPath(path)})`,
      };
    }
    return { kind: 'pass' };
  }

  if (agentId === 'spec' && toolName === 'run_command') {
    const argv =
      typeof input === 'object' &&
      input !== null &&
      'argv' in input &&
      Array.isArray(Reflect.get(input, 'argv'))
        ? (Reflect.get(input, 'argv') as unknown[]).map(String)
        : [];
    if (isSpecAllowlistedCommand(argv)) {
      return { kind: 'auto_approve', reason: 'spec_brain_sync' };
    }
    return {
      kind: 'deny',
      reason: 'spec agent may only run allowlisted brain sync commands',
    };
  }

  return { kind: 'pass' };
}
