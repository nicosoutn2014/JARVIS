import type { PermissionLevel, ToolDeclaration } from '@jarvis/contracts';

export interface EvaluationResult {
  level: PermissionLevel;
  scope: string[];
  reversible: boolean;
  affected: string[];
  actionSummary: string;
  /** When set, the action is denied without prompting the user. */
  denied?: string;
}

const SHELL_META = /[;&|`$<>(){}]|\\n|\n|\r/;

/** Dangerous argv patterns that are always level-4 denied. */
export function isHardDeniedCommand(argv: string[]): string | undefined {
  if (argv.length === 0) return 'Empty command';
  const bin = basename(argv[0]!);
  if (bin === 'sudo' || bin === 'su' || bin === 'doas') {
    return 'Privilege escalation is denied by default';
  }
  if (bin === 'rm') {
    const flags = argv.slice(1).join(' ');
    if (flags.includes('-r') || flags.includes('-R') || flags.includes('--recursive')) {
      return 'Recursive delete is denied by default';
    }
  }
  if (bin === 'git') {
    const rest = argv.slice(1);
    if (
      rest[0] === 'push' &&
      rest.some((a) => a === '--force' || a === '-f' || a.startsWith('--force'))
    ) {
      return 'Force push is denied by default';
    }
    if (rest[0] === 'clean' && rest.some((a) => a === '-fd' || a === '-ffd' || a.includes('x'))) {
      return 'Destructive git clean is denied by default';
    }
  }
  if (bin === 'chmod' || bin === 'chown' || bin === 'mkfs' || bin === 'dd') {
    return `${bin} is denied by default`;
  }
  if (bin === 'sh' || bin === 'bash' || bin === 'zsh' || bin === 'fish' || bin === 'csh') {
    return 'Interactive shells are denied; use argv allowlisted tools only';
  }
  for (const arg of argv) {
    if (SHELL_META.test(arg)) {
      return 'Shell metacharacters in argv are denied';
    }
  }
  if (argv[0]!.includes('/') && !argv[0]!.startsWith('./')) {
    // Absolute paths to binaries outside allowlist are handled by allowlist;
    // still block obvious system paths.
    if (
      argv[0]!.startsWith('/bin/') ||
      argv[0]!.startsWith('/sbin/') ||
      argv[0]!.startsWith('/usr/sbin/')
    ) {
      if (!['node', 'npm', 'pnpm', 'git', 'cargo'].includes(bin)) {
        return 'Executable path outside allowlist policy';
      }
    }
  }
  return undefined;
}

function basename(p: string): string {
  const parts = p.split(/[/\\]/);
  return parts[parts.length - 1] ?? p;
}

export type CommandTier = 1 | 2 | 4;

/**
 * Classify an argv for run_command. Returns 4 when hard-denied or not allowlisted.
 */
export function classifyCommand(argv: string[]): {
  tier: CommandTier;
  reason?: string;
  scope: string;
} {
  const denied = isHardDeniedCommand(argv);
  if (denied) return { tier: 4, reason: denied, scope: `exec:${argv.join(' ')}` };

  const bin = basename(argv[0]!);
  const args = argv.slice(1);
  const scope = `exec:${[bin, ...args].join(' ')}`;

  // npx resolves and executes packages, potentially fetched from the network.
  // That is a level-3 external action, which is not enabled yet.
  if (bin === 'npx' || bin === 'pnpx' || bin === 'bunx') {
    return {
      tier: 4,
      reason: `${bin} executes resolved (possibly remote) packages; requires level 3+ (not yet enabled)`,
      scope,
    };
  }

  // Level 2
  if (bin === 'pnpm' || bin === 'npm' || bin === 'yarn' || bin === 'bun') {
    if (args[0] === 'install' || args[0] === 'ci' || args[0] === 'add' || args[0] === 'remove') {
      return { tier: 2, scope };
    }
    // `run <script>` executes whatever package.json defines, through a shell.
    // The argv preview cannot show that, so it is never a level-1 action.
    if (args[0] === 'run' || args[0] === 'run-script' || args[0] === 'exec') {
      return { tier: 2, scope };
    }
  }
  // An interpreter given a script file runs arbitrary code with full process
  // privileges — the sandbox does not contain it. Never level 1.
  if (bin === 'node' && args.some((a) => !a.startsWith('-'))) {
    return { tier: 2, scope };
  }
  if (
    (bin === 'python' || bin === 'python3') &&
    args.some((a) => a === '-c' || a === '-e' || a === '--eval')
  ) {
    return { tier: 4, reason: 'python -c / -e is denied', scope };
  }
  if ((bin === 'python' || bin === 'python3') && args.some((a) => !a.startsWith('-'))) {
    return { tier: 2, scope };
  }
  if (bin === 'git') {
    if (args[0] === 'add' || args[0] === 'commit' || args[0] === 'stash') {
      return { tier: 2, scope };
    }
    if (args[0] === 'push' || args[0] === 'pull' || args[0] === 'fetch') {
      return {
        tier: 4,
        reason: 'Network git operations require level 3+ (not yet enabled)',
        scope,
      };
    }
  }

  // Level 1 allowlist
  const level1Bins = new Set([
    'pnpm',
    'npm',
    'node',
    'tsc',
    'eslint',
    'prettier',
    'vitest',
    'cargo',
    'git',
  ]);
  if (!level1Bins.has(bin)) {
    return { tier: 4, reason: `Binary "${bin}" is not on the allowlist`, scope };
  }

  if (bin === 'git') {
    const ok = new Set(['status', 'diff', 'log', 'branch', 'show', 'rev-parse', 'describe']);
    if (!args[0] || !ok.has(args[0])) {
      return { tier: 4, reason: `git ${args[0] ?? ''} is not allowlisted at level 1`, scope };
    }
  }
  if (bin === 'cargo') {
    const ok = new Set(['check', 'test', 'build', 'clippy', 'fmt']);
    if (!args[0] || !ok.has(args[0])) {
      return { tier: 4, reason: `cargo ${args[0] ?? ''} is not allowlisted`, scope };
    }
  }
  if (bin === 'node' && args.some((a) => a === '-e' || a === '--eval')) {
    return { tier: 4, reason: 'node -e / --eval is denied', scope };
  }

  return { tier: 1, scope };
}

export function evaluateWritePatch(input: unknown): EvaluationResult {
  const obj = (input ?? {}) as { path?: unknown; create?: unknown };
  const path = typeof obj.path === 'string' ? obj.path : '';
  if (!path) {
    return {
      level: 1,
      scope: ['write:'],
      reversible: true,
      affected: [],
      actionSummary: 'Invalid write_patch (missing path)',
      denied: 'path is required',
    };
  }
  if (path.includes('..') || path.startsWith('/')) {
    return {
      level: 4,
      scope: [`write:${path}`],
      reversible: false,
      affected: [path],
      actionSummary: `Write ${path}`,
      denied: 'Path must be project-relative without ..',
    };
  }
  const creating = obj.create === true;
  return {
    level: 1,
    scope: [`write:${path}`],
    reversible: true,
    affected: [path],
    actionSummary: creating ? `Create file ${path}` : `Patch file ${path}`,
  };
}

export function evaluateRenamePath(input: unknown): EvaluationResult {
  const obj = (input ?? {}) as { from?: unknown; to?: unknown };
  const from = typeof obj.from === 'string' ? obj.from : '';
  const to = typeof obj.to === 'string' ? obj.to : '';
  if (!from || !to) {
    return {
      level: 1,
      scope: ['rename:'],
      reversible: true,
      affected: [],
      actionSummary: 'Invalid rename_path (missing from/to)',
      denied: 'from and to are required',
    };
  }
  if (
    from.includes('..') ||
    to.includes('..') ||
    from.startsWith('/') ||
    to.startsWith('/')
  ) {
    return {
      level: 4,
      scope: [`rename:${from}`, `rename:${to}`],
      reversible: false,
      affected: [from, to],
      actionSummary: `Rename ${from} → ${to}`,
      denied: 'Paths must be project-relative without ..',
    };
  }
  return {
    level: 1,
    // Include write: scopes so a prior write/** session receipt can cover renames.
    scope: [`rename:${from}`, `rename:${to}`, `write:${from}`, `write:${to}`],
    reversible: true,
    affected: [from, to],
    actionSummary: `Rename ${from} → ${to}`,
  };
}

export function evaluateRunCommand(input: unknown): EvaluationResult {
  const obj = (input ?? {}) as { argv?: unknown };
  const argv = Array.isArray(obj.argv) ? obj.argv.map(String) : [];
  const classified = classifyCommand(argv);
  if (classified.tier === 4) {
    return {
      level: 4,
      scope: [classified.scope],
      reversible: false,
      affected: [argv.join(' ')],
      actionSummary: `Run ${argv.join(' ')}`,
      denied: classified.reason ?? 'Command denied by default',
    };
  }
  return {
    level: classified.tier,
    scope: [classified.scope],
    reversible: classified.tier === 1,
    affected: [argv.join(' ')],
    actionSummary: `Run ${argv.join(' ')}`,
  };
}

export function evaluateMemoryPropose(input: unknown): EvaluationResult {
  if (typeof input !== 'object' || input === null) {
    return {
      level: 2,
      scope: ['memory:propose'],
      reversible: true,
      affected: [],
      actionSummary: 'Propose memory',
      denied: 'Invalid memory proposal',
    };
  }
  const body = input as {
    content?: unknown;
    kind?: unknown;
    source?: unknown;
    confidence?: unknown;
    sensitivity?: unknown;
  };
  const content = typeof body.content === 'string' ? body.content : '';
  const kind = typeof body.kind === 'string' ? body.kind : 'project';
  const source = typeof body.source === 'string' ? body.source : '';
  const confidence = typeof body.confidence === 'number' ? body.confidence : 0.5;
  const sensitivity =
    body.sensitivity === 'high_impact' || body.sensitivity === 'sensitive'
      ? body.sensitivity
      : 'normal';
  const level: 1 | 2 =
    sensitivity === 'high_impact' || sensitivity === 'sensitive' || confidence < 0.5 ? 2 : 1;
  const preview = content.length > 120 ? `${content.slice(0, 117)}…` : content;
  return {
    level,
    scope: [`memory:${kind}`],
    reversible: true,
    affected: source ? [source] : [],
    actionSummary: `Remember (${kind}/${sensitivity}): ${preview}`,
  };
}

export function evaluateRunTests(input: unknown): EvaluationResult {
  const obj = (input ?? {}) as { argv?: unknown; script?: unknown };
  const knownScripts = new Set(['test', 'test:unit', 'test:ci', 'vitest']);
  if (Array.isArray(obj.argv) && obj.argv.length > 0) {
    const argv = obj.argv.map(String);
    const classified = classifyCommand(argv);
    if (classified.tier === 4) {
      return {
        level: 4,
        scope: [classified.scope],
        reversible: false,
        affected: [argv.join(' ')],
        actionSummary: `Run tests: ${argv.join(' ')}`,
        denied: classified.reason ?? 'Command denied',
      };
    }
    const level = classified.tier === 1 ? 1 : 2;
    return {
      level,
      scope: [classified.scope],
      reversible: true,
      affected: [argv.join(' ')],
      actionSummary: `Run tests: ${argv.join(' ')}`,
    };
  }
  if (typeof obj.script === 'string' && obj.script.length > 0) {
    const level = knownScripts.has(obj.script) ? 1 : 2;
    return {
      level,
      scope: [`exec:test-script:${obj.script}`],
      reversible: true,
      affected: [obj.script],
      actionSummary:
        level === 1
          ? `Run known test script ${obj.script}`
          : `Run unknown script ${obj.script} (confirm)`,
    };
  }
  return {
    level: 1,
    scope: ['exec:run_tests:auto'],
    reversible: true,
    affected: [],
    actionSummary: 'Run detected project tests',
  };
}

export function evaluateTool(declaration: ToolDeclaration, input: unknown): EvaluationResult {
  if (declaration.requiredLevel === 4) {
    return {
      level: 4,
      scope: [`tool:${declaration.name}`],
      reversible: false,
      affected: [],
      actionSummary: declaration.name,
      denied: 'Tool is denied by default',
    };
  }

  if (declaration.name === 'write_patch') {
    return evaluateWritePatch(input);
  }
  if (declaration.name === 'rename_path') {
    return evaluateRenamePath(input);
  }
  if (declaration.name === 'run_command') {
    return evaluateRunCommand(input);
  }
  if (declaration.name === 'memory_propose') {
    return evaluateMemoryPropose(input);
  }
  if (declaration.name === 'run_tests') {
    return evaluateRunTests(input);
  }
  if (declaration.name === 'create_commit') {
    const body = typeof input === 'object' && input !== null ? input : {};
    const raw = 'message' in body ? Reflect.get(body, 'message') : undefined;
    const msg = typeof raw === 'string' ? raw.slice(0, 80) : '';
    return {
      level: 2,
      scope: ['git:commit'],
      reversible: false,
      affected: msg ? [msg] : [],
      actionSummary: `Create commit: ${msg || '(empty)'}`,
    };
  }
  if (declaration.name === 'create_branch') {
    const body = typeof input === 'object' && input !== null ? input : {};
    const raw = 'name' in body ? Reflect.get(body, 'name') : undefined;
    const name = typeof raw === 'string' ? raw : '';
    return {
      level: 1,
      scope: [`git:branch:${name}`],
      reversible: true,
      affected: name ? [name] : [],
      actionSummary: `Create branch ${name}`,
    };
  }
  if (declaration.name === 'stage_files') {
    const body = typeof input === 'object' && input !== null ? input : {};
    const raw = 'paths' in body ? Reflect.get(body, 'paths') : undefined;
    const paths = Array.isArray(raw) ? raw.map((p) => String(p)) : [];
    return {
      level: 1,
      scope: paths.map((p) => `git:add:${p}`),
      reversible: true,
      affected: paths,
      actionSummary: `Stage ${paths.join(', ') || 'files'}`,
    };
  }
  if (declaration.name === 'start_service') {
    const body = typeof input === 'object' && input !== null ? input : {};
    const raw = 'argv' in body ? Reflect.get(body, 'argv') : undefined;
    const argv = Array.isArray(raw) ? raw.map((a) => String(a)) : [];
    const classified = classifyCommand(argv);
    if (classified.tier === 4) {
      return {
        level: 4,
        scope: [classified.scope],
        reversible: false,
        affected: [argv.join(' ')],
        actionSummary: `Start service: ${argv.join(' ')}`,
        denied: classified.reason ?? 'Command denied',
      };
    }
    return {
      level: 2,
      scope: [classified.scope],
      reversible: true,
      affected: [argv.join(' ')],
      actionSummary: `Start service: ${argv.join(' ')}`,
    };
  }
  if (declaration.name === 'browser_session') {
    const body = typeof input === 'object' && input !== null ? input : {};
    const rawUrl = 'url' in body ? Reflect.get(body, 'url') : undefined;
    const url = typeof rawUrl === 'string' ? rawUrl : '';
    const headed = 'headed' in body && Reflect.get(body, 'headed') === true;
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      return {
        level: 4,
        scope: ['browser:denied'],
        reversible: false,
        affected: [url],
        actionSummary: 'browser_session',
        denied: 'Only http(s) public URLs are allowed',
      };
    }
    return {
      level: 3,
      scope: [`browser:${url}`],
      reversible: true,
      affected: [url],
      actionSummary: `Browse ${url}${headed ? ' (headed)' : ''}`,
    };
  }
  if (declaration.name === 'open_urls') {
    const body = typeof input === 'object' && input !== null ? input : {};
    const rawUrls = 'urls' in body ? Reflect.get(body, 'urls') : undefined;
    const urls = Array.isArray(rawUrls)
      ? rawUrls.filter((u): u is string => typeof u === 'string')
      : [];
    const bad = urls.find((u) => !u.startsWith('http://') && !u.startsWith('https://'));
    if (urls.length === 0 || bad) {
      return {
        level: 4,
        scope: ['browser:denied'],
        reversible: false,
        affected: bad ? [bad] : [],
        actionSummary: 'open_urls',
        denied: 'Only http(s) public URLs are allowed',
      };
    }
    return {
      level: declaration.requiredLevel,
      scope: urls.map((u) => `browser:open:${u}`),
      reversible: true,
      affected: urls,
      actionSummary:
        urls.length === 1
          ? `Open in browser: ${urls[0]}`
          : `Open ${String(urls.length)} pages in default browser`,
    };
  }

  if (declaration.name === 'mongo_query') {
    return {
      level: declaration.requiredLevel,
      scope: [`tool:${declaration.name}`],
      reversible: declaration.reversible,
      affected: mongoAffected(input),
      actionSummary: summarizeMongoQuery(input),
    };
  }
  if (declaration.name === 'mongo_schema') {
    return {
      level: declaration.requiredLevel,
      scope: [`tool:${declaration.name}`],
      reversible: declaration.reversible,
      affected: mongoAffected(input),
      actionSummary: summarizeMongoSchema(input),
    };
  }
  if (declaration.name === 'cloudwatch_logs') {
    return {
      level: declaration.requiredLevel,
      scope: [`tool:${declaration.name}`],
      reversible: declaration.reversible,
      affected: cloudwatchAffected(input),
      actionSummary: summarizeCloudwatchLogs(input),
    };
  }
  if (declaration.name === 'save_result_panel') {
    const path = readString(input, 'path');
    const name = readString(input, 'name');
    const target = path
      ? path
      : name
        ? `specs/proposals/YYYY-MM-DD-${name}/`
        : 'specs/proposals/YYYY-MM-DD-{active}/';
    return {
      level: declaration.requiredLevel,
      scope: [`tool:${declaration.name}`, `path:${target}`],
      reversible: declaration.reversible,
      affected: [target],
      actionSummary: `Save result panel → ${target}`,
    };
  }

  return {
    level: declaration.requiredLevel,
    scope: [`tool:${declaration.name}`],
    reversible: declaration.reversible,
    affected: [],
    // Prefer a short name over the long tool description (UI truncates poorly).
    actionSummary: declaration.name,
  };
}

function readString(input: unknown, field: string): string {
  if (typeof input !== 'object' || input === null) return '';
  const v = Reflect.get(input, field);
  return typeof v === 'string' ? v : '';
}

function summarizeMongoQuery(input: unknown): string {
  const action = readString(input, 'action') || 'find';
  const collection = readString(input, 'collection') || '?';
  const sort =
    typeof input === 'object' && input !== null ? Reflect.get(input, 'sort') : undefined;
  const sortBits =
    typeof sort === 'object' && sort !== null
      ? Object.entries(sort as Record<string, unknown>)
          .map(([k, v]) => `${k}:${String(v)}`)
          .join(',')
      : '';
  const limitRaw =
    typeof input === 'object' && input !== null ? Reflect.get(input, 'limit') : undefined;
  const limit =
    typeof limitRaw === 'number' && Number.isFinite(limitRaw) ? ` limit ${String(limitRaw)}` : '';
  const sortPart = sortBits ? ` sort ${sortBits}` : '';
  return `Mongo ${action} ${collection}${sortPart}${limit}`.slice(0, 500);
}

function summarizeMongoSchema(input: unknown): string {
  const action = readString(input, 'action') || 'sample';
  if (action === 'list_collections') return 'Mongo schema · list collections';
  const collection = readString(input, 'collection') || '?';
  return `Mongo schema · sample ${collection}`;
}

function summarizeCloudwatchLogs(input: unknown): string {
  const action = readString(input, 'action') || 'filter';
  const logGroup = readString(input, 'logGroup') || '?';
  return `CloudWatch ${action} · ${logGroup}`.slice(0, 500);
}

function mongoAffected(input: unknown): string[] {
  const collection = readString(input, 'collection');
  return collection ? [collection] : [];
}

function cloudwatchAffected(input: unknown): string[] {
  const logGroup = readString(input, 'logGroup');
  return logGroup ? [logGroup] : [];
}

/** Glob-ish scope match: `write:src/**` matches `write:src/a.ts`. */
export function scopeMatches(granted: string, requested: string): boolean {
  if (granted === requested) return true;
  if (granted.endsWith('/**')) {
    const prefix = granted.slice(0, -3);
    return requested === prefix || requested.startsWith(prefix + '/');
  }
  if (granted.endsWith('/*')) {
    const prefix = granted.slice(0, -2);
    if (!requested.startsWith(prefix + '/')) return false;
    const rest = requested.slice(prefix.length + 1);
    return rest.length > 0 && !rest.includes('/');
  }
  return false;
}

export function receiptCovers(receiptScopes: string[], requestedScopes: string[]): boolean {
  return requestedScopes.every((req) => receiptScopes.some((g) => scopeMatches(g, req)));
}
