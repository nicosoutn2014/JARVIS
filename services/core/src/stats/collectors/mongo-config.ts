/**
 * Resolve Mongo URI + db name from project stats config + secrets.
 * Shared by the bookings collector and the read-only mongo_query tool.
 */
import type { ProjectStatsConfig } from '../config.js';
import { secretPresent } from '../secrets.js';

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
