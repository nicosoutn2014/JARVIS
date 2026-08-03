import type { Project } from '@jarvis/contracts';
import type { AutonomyConfig, ProjectStatsConfig } from '../stats/config.js';
import { loadProjectSecrets } from '../stats/secrets.js';
import {
  classifyIssues,
  listUnresolvedIssues,
  resolveSentryApiConfig,
  updateIssueStatus,
  type ClassifiedSentryIssue,
} from '../stats/collectors/sentry-api.js';
import type { AutonomyStore } from './store.js';
import { inQuietHours, localClockParts } from './quiet-hours.js';

export interface AutonomyTickResult {
  classified: number;
  ledgerWrote: number;
  resolved: number;
  proposedResolve: number;
  p0: number;
  skippedReason?: string;
}

function defaultAutonomy(config: ProjectStatsConfig): AutonomyConfig {
  return config.autonomy ?? {
    enabled: true,
    dryRun: true,
    sentryResolve: false,
    escalateP0: false,
    intervalMinutes: 60,
    quietHours: { start: 22, end: 8 },
    maxResolvesPerTick: 5,
    maxP0EscalationsPerDay: 3,
    unsolicitedBriefMaxPerHours: 4,
    briefAt: '09:30',
  };
}

/** One autonomy tick: classify Sentry → ledger (+ optional resolve). */
export async function runAutonomyTick(options: {
  project: Project;
  config: ProjectStatsConfig;
  store: AutonomyStore;
  signal?: AbortSignal;
  /** When set, used by Phase C to start Spec jobs for P0s. */
  onP0?: (item: ClassifiedSentryIssue) => Promise<void>;
}): Promise<AutonomyTickResult> {
  const autonomy = defaultAutonomy(options.config);
  if (!autonomy.enabled) {
    return { classified: 0, ledgerWrote: 0, resolved: 0, proposedResolve: 0, p0: 0, skippedReason: 'disabled' };
  }
  const clock = localClockParts(options.config.timezone);
  if (inQuietHours(clock.hour, autonomy.quietHours)) {
    return {
      classified: 0,
      ledgerWrote: 0,
      resolved: 0,
      proposedResolve: 0,
      p0: 0,
      skippedReason: 'quiet_hours',
    };
  }

  const secrets = await loadProjectSecrets(options.project.rootPath);
  const apiCfg = resolveSentryApiConfig(options.config, secrets);
  if (!apiCfg.ok) {
    return {
      classified: 0,
      ledgerWrote: 0,
      resolved: 0,
      proposedResolve: 0,
      p0: 0,
      skippedReason: apiCfg.error,
    };
  }

  const issues = await listUnresolvedIssues(apiCfg.api, options.signal);
  const classified = classifyIssues(issues);
  let ledgerWrote = 0;
  let resolved = 0;
  let proposedResolve = 0;
  let p0 = 0;

  const p0s = classified.filter((c) => c.severity === 'P0');
  const noise = classified.filter((c) => c.proposeResolve);
  const summaryP0 = p0s.slice(0, 3).map((c) => c.issue.shortId).join(', ');
  const summaryNoise = noise.slice(0, 3).map((c) => c.issue.shortId).join(', ');

  if (classified.length > 0) {
    await options.store.append({
      kind: 'sentry.classify',
      dryRun: autonomy.dryRun,
      summary:
        `Classified ${String(classified.length)} unresolved` +
        (p0s.length ? ` · P0: ${summaryP0 || String(p0s.length)}` : '') +
        (noise.length ? ` · noise/stale: ${summaryNoise || String(noise.length)}` : '') +
        (autonomy.dryRun ? ' (dry-run)' : ''),
      refs: p0s[0]
        ? {
            sentryIssueId: p0s[0].issue.id,
            sentryShortId: p0s[0].issue.shortId,
            severity: 'P0',
          }
        : {},
    });
    ledgerWrote += 1;
  }

  for (const item of noise.slice(0, autonomy.maxResolvesPerTick)) {
    if (autonomy.dryRun || !autonomy.sentryResolve) {
      await options.store.append({
        kind: 'sentry.resolve.proposed',
        dryRun: true,
        summary: `Propose resolve ${item.issue.shortId}: ${item.reason}`,
        refs: {
          sentryIssueId: item.issue.id,
          sentryShortId: item.issue.shortId,
          severity: item.severity,
        },
      });
      ledgerWrote += 1;
      proposedResolve += 1;
      continue;
    }
    await updateIssueStatus(apiCfg.api, item.issue.id, 'resolved', options.signal);
    await options.store.append({
      kind: 'sentry.resolve',
      dryRun: false,
      summary: `Resolved ${item.issue.shortId}: ${item.reason}`,
      refs: {
        sentryIssueId: item.issue.id,
        sentryShortId: item.issue.shortId,
        severity: item.severity,
      },
    });
    ledgerWrote += 1;
    resolved += 1;
  }

  for (const item of p0s) {
    p0 += 1;
    if (!autonomy.escalateP0 || autonomy.dryRun || !options.onP0) continue;
    const already = options.store.p0EscalationsToday(clock.ymd);
    if (already >= autonomy.maxP0EscalationsPerDay) break;
    // Dedup: skip if unbriefed spec.fix already references this issue
    const pending = options.store.listUnbriefed().some(
      (e) => e.kind === 'spec.fix' && e.refs.sentryIssueId === item.issue.id,
    );
    if (pending) continue;
    await options.onP0(item);
    await options.store.bumpP0Escalation(clock.ymd);
  }

  return { classified: classified.length, ledgerWrote, resolved, proposedResolve, p0 };
}
