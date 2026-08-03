/**
 * Shared Sentry REST helpers (list / get / latest event / classify / resolve / reopen).
 * Direct HTTP + Bearer token — no MCP.
 */
import type { ProjectStatsConfig } from '../config.js';
import { secretPresent } from '../secrets.js';

export interface SentryIssue {
  id: string;
  shortId: string;
  title: string;
  culprit: string;
  level: string;
  count: number;
  userCount: number;
  firstSeen: string;
  lastSeen: string;
  permalink: string;
  status: string;
  metadata?: { type?: string; value?: string };
}

export interface SentryStackFrame {
  filename?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  inApp?: boolean;
  contextLine?: string;
}

export interface SentryLatestEvent {
  eventId: string;
  title?: string;
  message?: string;
  platform?: string;
  datetime?: string;
  environment?: string;
  release?: string;
  culprit?: string;
  topFrames: SentryStackFrame[];
  tags: Array<{ key: string; value: string }>;
}

export interface SentryIssueDetail {
  issue: SentryIssue;
  event?: SentryLatestEvent;
  /** Short speakable summary for Jarvis (facts only). */
  spokenHint: string;
}

export type SentrySeverity = 'P0' | 'P1' | 'P2' | 'noise';

export interface ClassifiedSentryIssue {
  issue: SentryIssue;
  severity: SentrySeverity;
  reason: string;
  /** Suggest resolve when noise / stale. */
  proposeResolve: boolean;
}

export interface SentryApiConfig {
  token: string;
  org: string;
  projectId: string;
  /** Sentry release environment tag (default: production). */
  environment: string;
  regionUrl: string;
  issuesListUrl: string;
}

const PAYMENT_RE =
  /\b(payment|checkout|stripe|mercadopago|mercado\s*pago|billing|invoice|charge)\b/i;
const STALE_MS = 14 * 24 * 60 * 60 * 1000;

export function resolveSentryApiConfig(
  config: ProjectStatsConfig,
  secrets: Record<string, string>,
): { ok: true; api: SentryApiConfig } | { ok: false; error: string } {
  const src = config.sources['sentry'] ?? {};
  const envKey = typeof src.env === 'string' ? src.env : 'SENTRY_AUTH_TOKEN';
  if (!secretPresent(secrets, envKey)) {
    return { ok: false, error: `missing_secret:${envKey}` };
  }
  const org =
    (typeof src.org === 'string' && src.org) ||
    secrets['SENTRY_ORG_SLUG'] ||
    'clickchef';
  const projectId =
    (typeof src.projectId === 'string' && src.projectId) ||
    (typeof src.project === 'string' && src.project) ||
    secrets['SENTRY_RN_PROJECT_ID'] ||
    '';
  const regionUrl = (
    (typeof src.regionUrl === 'string' && src.regionUrl) ||
    secrets['SENTRY_REGION_URL'] ||
    'https://us.sentry.io'
  ).replace(/\/$/, '');
  if (!org || !projectId) {
    return { ok: false, error: 'missing_org_or_project' };
  }
  // Ops only cares about production; never mix development noise into briefs/autonomy.
  const environment =
    (typeof src.environment === 'string' && src.environment.trim()) || 'production';
  const token = secrets[envKey]!;
  const numericId = /^\d+$/.test(projectId);
  const issueQuery = encodeURIComponent(`is:unresolved environment:${environment}`);
  const issuesListUrl = numericId
    ? `${regionUrl}/api/0/organizations/${encodeURIComponent(org)}/issues/?project=${encodeURIComponent(projectId)}&query=${issueQuery}&statsPeriod=14d`
    : `${regionUrl}/api/0/projects/${encodeURIComponent(org)}/${encodeURIComponent(projectId)}/issues/?query=${issueQuery}&statsPeriod=14d`;
  return {
    ok: true,
    api: { token, org, projectId, environment, regionUrl, issuesListUrl },
  };
}

function parseIssue(raw: unknown): SentryIssue | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const id = Reflect.get(raw, 'id');
  const title = Reflect.get(raw, 'title');
  if (typeof id !== 'string' || typeof title !== 'string') return undefined;
  const shortId = Reflect.get(raw, 'shortId');
  const culprit = Reflect.get(raw, 'culprit');
  const level = Reflect.get(raw, 'level');
  const count = Reflect.get(raw, 'count');
  const userCount = Reflect.get(raw, 'userCount');
  const firstSeen = Reflect.get(raw, 'firstSeen');
  const lastSeen = Reflect.get(raw, 'lastSeen');
  const permalink = Reflect.get(raw, 'permalink');
  const status = Reflect.get(raw, 'status');
  return {
    id,
    shortId: typeof shortId === 'string' ? shortId : id,
    title,
    culprit: typeof culprit === 'string' ? culprit : '',
    level: typeof level === 'string' ? level : 'error',
    count: typeof count === 'string' ? Number(count) || 0 : typeof count === 'number' ? count : 0,
    userCount: typeof userCount === 'number' ? userCount : 0,
    firstSeen: typeof firstSeen === 'string' ? firstSeen : '',
    lastSeen: typeof lastSeen === 'string' ? lastSeen : '',
    permalink: typeof permalink === 'string' ? permalink : '',
    status: typeof status === 'string' ? status : 'unresolved',
  };
}

async function sentryGetJson(
  api: SentryApiConfig,
  url: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${api.token}`,
      Accept: 'application/json',
    },
    ...(signal !== undefined ? { signal } : {}),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`sentry_http_${String(res.status)}${body ? `: ${body.slice(0, 120)}` : ''}`);
  }
  return res.json() as Promise<unknown>;
}

export async function listUnresolvedIssues(
  api: SentryApiConfig,
  signal?: AbortSignal,
): Promise<SentryIssue[]> {
  const json = await sentryGetJson(api, api.issuesListUrl, signal);
  const list = Array.isArray(json) ? json : [];
  const out: SentryIssue[] = [];
  for (const item of list) {
    const parsed = parseIssue(item);
    if (parsed) out.push(parsed);
  }
  return out;
}

/** Resolve numeric issue id or shortId (e.g. REACT-NATIVE-2R). */
export async function resolveIssueRef(
  api: SentryApiConfig,
  ref: string,
  signal?: AbortSignal,
): Promise<SentryIssue | undefined> {
  const trimmed = ref.trim();
  if (!trimmed) return undefined;

  if (/^\d+$/.test(trimmed)) {
    const json = await sentryGetJson(
      api,
      `${api.regionUrl}/api/0/issues/${encodeURIComponent(trimmed)}/`,
      signal,
    );
    return parseIssue(json);
  }

  const fromList = (await listUnresolvedIssues(api, signal)).find(
    (i) => i.shortId.toLowerCase() === trimmed.toLowerCase() || i.id === trimmed,
  );
  if (fromList) return fromList;

  const q = encodeURIComponent(trimmed);
  const url = `${api.regionUrl}/api/0/organizations/${encodeURIComponent(api.org)}/issues/?query=${q}&limit=5`;
  const json = await sentryGetJson(api, url, signal);
  const list = Array.isArray(json) ? json : [];
  for (const item of list) {
    const parsed = parseIssue(item);
    if (!parsed) continue;
    if (
      parsed.shortId.toLowerCase() === trimmed.toLowerCase() ||
      parsed.id === trimmed
    ) {
      return parsed;
    }
  }
  // Best effort: first hit when the query was a shortId search.
  for (const item of list) {
    const parsed = parseIssue(item);
    if (parsed) return parsed;
  }
  return undefined;
}

export function parseLatestEvent(raw: unknown): SentryLatestEvent | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const eventId = Reflect.get(raw, 'eventID') ?? Reflect.get(raw, 'id');
  if (typeof eventId !== 'string' || eventId === '') return undefined;

  const title = Reflect.get(raw, 'title');
  const message = Reflect.get(raw, 'message');
  const platform = Reflect.get(raw, 'platform');
  const datetime = Reflect.get(raw, 'dateCreated') ?? Reflect.get(raw, 'datetime');
  const culprit = Reflect.get(raw, 'culprit');

  const tagsRaw = Reflect.get(raw, 'tags');
  const tags: Array<{ key: string; value: string }> = [];
  if (Array.isArray(tagsRaw)) {
    for (const t of tagsRaw) {
      if (!t || typeof t !== 'object') continue;
      const key = Reflect.get(t, 'key');
      const value = Reflect.get(t, 'value');
      if (typeof key === 'string' && typeof value === 'string') {
        tags.push({ key, value });
      }
    }
  }

  const envTag = tags.find((t) => t.key === 'environment')?.value;
  const releaseTag = tags.find((t) => t.key === 'release')?.value;
  const topFrames = extractTopFrames(raw, 8);

  return {
    eventId,
    ...(typeof title === 'string' ? { title } : {}),
    ...(typeof message === 'string' && message.trim() !== '' ? { message } : {}),
    ...(typeof platform === 'string' ? { platform } : {}),
    ...(typeof datetime === 'string' ? { datetime } : {}),
    ...(envTag !== undefined ? { environment: envTag } : {}),
    ...(releaseTag !== undefined ? { release: releaseTag } : {}),
    ...(typeof culprit === 'string' ? { culprit } : {}),
    topFrames,
    tags: tags.filter((t) =>
      ['environment', 'release', 'device', 'os', 'url', 'transaction'].includes(t.key),
    ),
  };
}

/** Exported for tests — walk exception / stacktrace entries. */
export function extractTopFrames(raw: unknown, max = 8): SentryStackFrame[] {
  if (!raw || typeof raw !== 'object') return [];
  const entries = Reflect.get(raw, 'entries');
  if (!Array.isArray(entries)) return [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const type = Reflect.get(entry, 'type');
    if (type !== 'exception') continue;
    const data = Reflect.get(entry, 'data');
    if (!data || typeof data !== 'object') continue;
    const values = Reflect.get(data, 'values');
    if (!Array.isArray(values)) continue;

    // Prefer the last exception value (innermost) with a stacktrace.
    for (let i = values.length - 1; i >= 0; i -= 1) {
      const val = values[i];
      if (!val || typeof val !== 'object') continue;
      const st = Reflect.get(val, 'stacktrace');
      if (!st || typeof st !== 'object') continue;
      const frames = Reflect.get(st, 'frames');
      if (!Array.isArray(frames) || frames.length === 0) continue;

      // Sentry frames are oldest→newest; speak the newest in-app first.
      const normalized = frames
        .map((f) => parseFrame(f))
        .filter((f): f is SentryStackFrame => f !== undefined);
      const inApp = normalized.filter((f) => f.inApp === true);
      const pick = (inApp.length > 0 ? inApp : normalized).slice(-max).reverse();
      return pick;
    }
  }
  return [];
}

function parseFrame(raw: unknown): SentryStackFrame | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const filename = Reflect.get(raw, 'filename') ?? Reflect.get(raw, 'absPath');
  const fn = Reflect.get(raw, 'function');
  const lineno = Reflect.get(raw, 'lineNo') ?? Reflect.get(raw, 'lineno');
  const colno = Reflect.get(raw, 'colNo') ?? Reflect.get(raw, 'colno');
  const inApp = Reflect.get(raw, 'inApp') ?? Reflect.get(raw, 'in_app');
  const contextLine = Reflect.get(raw, 'contextLine') ?? Reflect.get(raw, 'context_line');
  if (typeof filename !== 'string' && typeof fn !== 'string') return undefined;
  return {
    ...(typeof filename === 'string' ? { filename } : {}),
    ...(typeof fn === 'string' ? { function: fn } : {}),
    ...(typeof lineno === 'number' ? { lineno } : {}),
    ...(typeof colno === 'number' ? { colno } : {}),
    ...(typeof inApp === 'boolean' ? { inApp } : {}),
    ...(typeof contextLine === 'string' ? { contextLine } : {}),
  };
}

export async function getLatestEvent(
  api: SentryApiConfig,
  issueId: string,
  signal?: AbortSignal,
): Promise<SentryLatestEvent | undefined> {
  try {
    const json = await sentryGetJson(
      api,
      `${api.regionUrl}/api/0/issues/${encodeURIComponent(issueId)}/events/latest/`,
      signal,
    );
    return parseLatestEvent(json);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('sentry_http_404')) return undefined;
    throw err;
  }
}

export function buildIssueSpokenHint(
  issue: SentryIssue,
  event?: SentryLatestEvent,
  severity?: SentrySeverity,
): string {
  const parts = [
    `${issue.shortId}: ${issue.title}`,
    issue.culprit ? `Culprit ${issue.culprit}.` : '',
    `Level ${issue.level}, ${String(issue.count)} events, ${String(issue.userCount)} users.`,
    severity ? `Severity ${severity}.` : '',
  ];
  if (event?.environment) parts.push(`Environment ${event.environment}.`);
  if (event?.release) parts.push(`Release ${event.release}.`);
  const top = event?.topFrames?.[0];
  if (top) {
    const where = [top.filename, top.function].filter(Boolean).join(' · ');
    const line = top.lineno !== undefined ? `:${String(top.lineno)}` : '';
    parts.push(`Top frame ${where}${line}.`);
  }
  return parts.filter((p) => p.trim() !== '').join(' ').replace(/\s+/g, ' ').trim();
}

/** Issue detail + optional latest event (stack top frames). */
export async function getIssueDetail(
  api: SentryApiConfig,
  ref: string,
  signal?: AbortSignal,
): Promise<SentryIssueDetail | undefined> {
  const issue = await resolveIssueRef(api, ref, signal);
  if (!issue) return undefined;
  const event = await getLatestEvent(api, issue.id, signal);
  const classified = classifySentryIssue(issue);
  return {
    issue,
    ...(event !== undefined ? { event } : {}),
    spokenHint: buildIssueSpokenHint(issue, event, classified.severity),
  };
}

export async function updateIssueStatus(
  api: SentryApiConfig,
  issueId: string,
  status: 'resolved' | 'unresolved',
  signal?: AbortSignal,
): Promise<void> {
  const url = `${api.regionUrl}/api/0/issues/${encodeURIComponent(issueId)}/`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${api.token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ status }),
    ...(signal !== undefined ? { signal } : {}),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`sentry_update_${String(res.status)}${body ? `: ${body.slice(0, 120)}` : ''}`);
  }
}

/** Heuristic severity for autonomy / briefing. */
export function classifySentryIssue(issue: SentryIssue, now = Date.now()): ClassifiedSentryIssue {
  const blob = `${issue.title} ${issue.culprit} ${issue.metadata?.type ?? ''} ${issue.metadata?.value ?? ''}`;
  const lastMs = Date.parse(issue.lastSeen);
  const stale = Number.isFinite(lastMs) && now - lastMs > STALE_MS;
  const noRecent = issue.count === 0 || stale;

  if (noRecent && issue.level !== 'fatal') {
    return {
      issue,
      severity: 'noise',
      reason: stale ? 'No events in 14d — propose resolve as noise/stale' : 'Zero count — propose resolve',
      proposeResolve: true,
    };
  }

  if (
    issue.level === 'fatal' ||
    PAYMENT_RE.test(blob) ||
    issue.userCount >= 50
  ) {
    return {
      issue,
      severity: 'P0',
      reason:
        issue.level === 'fatal'
          ? 'fatal level'
          : PAYMENT_RE.test(blob)
            ? 'payment/checkout path'
            : `high userCount (${String(issue.userCount)})`,
      proposeResolve: false,
    };
  }

  if (issue.level === 'error' || issue.userCount >= 5) {
    return {
      issue,
      severity: 'P1',
      reason: issue.level === 'error' ? 'error level' : `userCount ${String(issue.userCount)}`,
      proposeResolve: false,
    };
  }

  return {
    issue,
    severity: 'P2',
    reason: `level=${issue.level}`,
    proposeResolve: false,
  };
}

export function classifyIssues(issues: SentryIssue[], now = Date.now()): ClassifiedSentryIssue[] {
  return issues.map((i) => classifySentryIssue(i, now));
}
