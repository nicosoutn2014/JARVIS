/**
 * Path-scoped auto-approval for writer specialists.
 * Skips the UI gate for safe in-project mutations that would otherwise hang
 * async jobs (chat stream is already closed when the permission fires).
 */

export function normalizeProjectRelPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

export function isSpecsWritePath(path: string): boolean {
  const p = normalizeProjectRelPath(path);
  return p === 'specs' || p.startsWith('specs/');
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
  if (!agentId || !WRITER_AGENTS.has(agentId)) return { kind: 'pass' };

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

  // Stats collectors are core-owned; skip UI so async jobs do not hang.
  if (agentId === 'stats' && toolName === 'stats_collect') {
    return { kind: 'auto_approve', reason: 'stats_collect' };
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
