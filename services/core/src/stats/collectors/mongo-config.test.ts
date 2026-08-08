import { describe, expect, it } from 'vitest';
import { formatMongoConnectError, resolveMongoConfig } from './mongo-config.js';
import type { ProjectStatsConfig } from '../config.js';

describe('formatMongoConnectError', () => {
  it('maps Atlas TLS alert 80 to an IP allowlist hint', () => {
    const msg = formatMongoConnectError(
      new Error(
        'SSL routines:ssl3_read_bytes:tlsv1 alert internal error:SSL alert number 80',
      ),
    );
    expect(msg).toMatch(/Network Access/i);
    expect(msg).toMatch(/IP/i);
  });
});

describe('resolveMongoConfig', () => {
  const base = {
    profile: 'clicknchef',
    timezone: 'America/Argentina/Buenos_Aires',
    metrics: [],
    sources: { mongo: { env: 'CLICKNCHEF_MONGO_URI', db: 'clicknchef' } },
    autonomy: {},
  } as unknown as ProjectStatsConfig;

  it('resolves uri and db when secret present', () => {
    const r = resolveMongoConfig(base, {
      CLICKNCHEF_MONGO_URI: 'mongodb://localhost/test',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.mongo.uri).toBe('mongodb://localhost/test');
    expect(r.mongo.dbName).toBe('clicknchef');
  });

  it('fails when secret missing', () => {
    const r = resolveMongoConfig(base, {});
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toBe('missing_secret:CLICKNCHEF_MONGO_URI');
  });
});
