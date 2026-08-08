import { describe, expect, it } from 'vitest';
import { FRESH_SNAPSHOT_MS, shouldCollectForRefresh } from './freshness.js';

describe('shouldCollectForRefresh', () => {
  const now = Date.parse('2026-08-05T15:00:00.000Z');

  it('collects when snapshot is missing', () => {
    expect(shouldCollectForRefresh(undefined, now)).toBe(true);
  });

  it('skips when snapshot is within the fresh window', () => {
    const collectedAt = new Date(now - 2 * 60_000).toISOString();
    expect(shouldCollectForRefresh(collectedAt, now)).toBe(false);
  });

  it('collects when snapshot is older than the fresh window', () => {
    const collectedAt = new Date(now - FRESH_SNAPSHOT_MS - 1).toISOString();
    expect(shouldCollectForRefresh(collectedAt, now)).toBe(true);
  });

  it('collects when collectedAt is unparseable', () => {
    expect(shouldCollectForRefresh('not-a-date', now)).toBe(true);
  });
});
