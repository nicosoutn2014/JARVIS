import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AutonomyStore } from './store.js';
import { canUnsolicitedBrief, inQuietHours, localClockParts } from './quiet-hours.js';
import { formatFixResolvesLine } from './format.js';
import {
  classifySentryIssue,
  resolveSentryApiConfig,
} from '../stats/collectors/sentry-api.js';
import type { ProjectStatsConfig } from '../stats/config.js';

const leftovers: string[] = [];

afterEach(async () => {
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('autonomy quiet hours + anti-spam', () => {
  it('handles wrap-around quiet hours', () => {
    expect(inQuietHours(23, { start: 22, end: 8 })).toBe(true);
    expect(inQuietHours(3, { start: 22, end: 8 })).toBe(true);
    expect(inQuietHours(10, { start: 22, end: 8 })).toBe(false);
  });

  it('allows unsolicited brief on P0 or after window', () => {
    expect(
      canUnsolicitedBrief({
        lastUnsolicitedBriefAt: new Date().toISOString(),
        maxHours: 4,
        hasP0Unbriefed: true,
      }),
    ).toBe(true);
    expect(
      canUnsolicitedBrief({
        lastUnsolicitedBriefAt: new Date(Date.now() - 5 * 3600_000).toISOString(),
        maxHours: 4,
        hasP0Unbriefed: false,
      }),
    ).toBe(true);
    expect(
      canUnsolicitedBrief({
        lastUnsolicitedBriefAt: new Date().toISOString(),
        maxHours: 4,
        hasP0Unbriefed: false,
      }),
    ).toBe(false);
  });

  it('formats local clock parts', () => {
    const p = localClockParts('America/Argentina/Buenos_Aires', new Date('2026-08-03T12:30:00.000Z'));
    expect(p.ymd).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(p.hm).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe('AutonomyStore', () => {
  it('appends and marks briefed', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-auto-'));
    leftovers.push(dir);
    // Point jarvis data dir via opening with a fake project under tmp — store uses jarvisDataDir.
    // Use openProject with a path; file lands under real jarvisDataDir keyed by hash — still fine.
    const store = await AutonomyStore.openProject(dir);
    const e = await store.append({
      kind: 'sentry.classify',
      summary: 'Classified 3 unresolved (dry-run)',
      dryRun: true,
      refs: { severity: 'P1' },
    });
    expect(store.listUnbriefed()).toHaveLength(1);
    expect(e.id).toBeTruthy();
    const n = await store.markBriefed();
    expect(n).toBe(1);
    expect(store.listUnbriefed()).toHaveLength(0);
  });

  it('patches Spec lines into FIX: resolves format for highlights', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-auto-'));
    leftovers.push(dir);
    const store = await AutonomyStore.openProject(dir);
    const e = await store.append({
      kind: 'spec.fix',
      summary: 'Opening Spec FIX for Sentry P0 CLICK-1: consumers app crash',
      refs: { issueTitle: 'consumers app crash', sentryShortId: 'CLICK-1' },
    });
    const line = formatFixResolvesLine('FIX-045', 'consumers app crash');
    await store.patchEntry(e.id, {
      summary: line,
      refs: { ...e.refs, fixId: 'FIX-045' },
    });
    expect(store.highlightLines()).toEqual([line]);
  });
});

describe('resolveSentryApiConfig', () => {
  const baseConfig = {
    profile: 'test',
    timezone: 'UTC',
    metrics: [],
    sources: {
      sentry: {
        env: 'SENTRY_AUTH_TOKEN',
        org: 'clickchef',
        projectId: '12345',
      },
    },
    autonomy: {},
  } as ProjectStatsConfig;

  it('scopes issue list to production by default', () => {
    const resolved = resolveSentryApiConfig(baseConfig, {
      SENTRY_AUTH_TOKEN: 'tok',
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.api.environment).toBe('production');
    expect(resolved.api.issuesListUrl).toContain(
      encodeURIComponent('is:unresolved environment:production'),
    );
  });

  it('allows overriding environment in stats.json', () => {
    const config = {
      ...baseConfig,
      sources: {
        sentry: {
          ...baseConfig.sources.sentry,
          environment: 'staging',
        },
      },
    } as ProjectStatsConfig;
    const resolved = resolveSentryApiConfig(config, { SENTRY_AUTH_TOKEN: 'tok' });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.api.environment).toBe('staging');
    expect(resolved.api.issuesListUrl).toContain(
      encodeURIComponent('is:unresolved environment:staging'),
    );
  });
});

describe('classifySentryIssue', () => {
  it('marks payment path as P0', () => {
    const c = classifySentryIssue({
      id: '1',
      shortId: 'CLICK-1',
      title: 'Checkout timeout on Stripe',
      culprit: 'payments',
      level: 'error',
      count: 12,
      userCount: 3,
      firstSeen: new Date().toISOString(),
      lastSeen: new Date().toISOString(),
      permalink: 'https://example.com',
      status: 'unresolved',
    });
    expect(c.severity).toBe('P0');
  });

  it('proposes resolve for stale noise', () => {
    const c = classifySentryIssue({
      id: '2',
      shortId: 'CLICK-2',
      title: 'Old warning',
      culprit: 'x',
      level: 'warning',
      count: 1,
      userCount: 0,
      firstSeen: '2020-01-01T00:00:00.000Z',
      lastSeen: '2020-01-02T00:00:00.000Z',
      permalink: 'https://example.com',
      status: 'unresolved',
    });
    expect(c.severity).toBe('noise');
    expect(c.proposeResolve).toBe(true);
  });
});
