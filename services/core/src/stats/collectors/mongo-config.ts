/**
 * Resolve Mongo URI + db name from project stats config + secrets.
 * Shared by the bookings collector and the read-only mongo_query tool.
 */
import type { ProjectStatsConfig } from '../config.js';
import { secretPresent } from '../secrets.js';

/**
 * Atlas often rejects unknown IPs with a bare TLS alert 80 (no cert, no auth
 * error). Surface that as something actionable instead of OpenSSL noise.
 */
export function formatMongoConnectError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const safe = raw
    .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb://***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
  if (/tlsv1 alert internal error|SSL alert number 80|ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR/i.test(safe)) {
    return (
      'TLS handshake rejected by Atlas (alert 80) — usually your public IP is ' +
      'not on Network Access. Add it in Atlas (or 0.0.0.0/0 for local dev) and retry.'
    );
  }
  return safe || 'mongo_failed';
}

export interface MongoResolvedConfig {
  uri: string;
  /** Undefined → driver default db from URI. */
  dbName?: string;
  envKey: string;
}

export function resolveMongoConfig(
  config: ProjectStatsConfig,
  secrets: Record<string, string>,
): { ok: true; mongo: MongoResolvedConfig } | { ok: false; error: string } {
  const src = config.sources['mongo'] ?? {};
  const envKey = typeof src.env === 'string' && src.env.trim() !== '' ? src.env : 'CLICKNCHEF_MONGO_URI';
  if (!secretPresent(secrets, envKey)) {
    return { ok: false, error: `missing_secret:${envKey}` };
  }
  const uri = secrets[envKey]!.trim();
  const dbName =
    typeof src.db === 'string' && src.db.trim() !== '' ? src.db.trim() : undefined;
  return {
    ok: true,
    mongo: {
      uri,
      envKey,
      ...(dbName !== undefined ? { dbName } : {}),
    },
  };
}
