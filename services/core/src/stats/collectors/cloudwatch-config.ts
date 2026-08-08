/**
 * Resolve CloudWatch Logs config from `.jarvis/stats.json` sources.cloudwatch.
 * Auth uses the AWS default credential chain (e.g. AWS_PROFILE=clicknchef).
 */
import type { ProjectStatsConfig } from '../config.js';

export interface CloudWatchConfig {
  region: string;
  /** Alias → full log group name (e.g. api → /ecs/...). */
  logGroups: Record<string, string>;
}

export function resolveCloudWatchConfig(
  config: ProjectStatsConfig,
): { ok: true; cloudwatch: CloudWatchConfig } | { ok: false; error: string } {
  const src = config.sources['cloudwatch'] ?? {};
  const regionRaw = Reflect.get(src, 'region');
  const region =
    typeof regionRaw === 'string' && regionRaw.trim() !== ''
      ? regionRaw.trim()
      : 'us-east-1';

  const groupsRaw = Reflect.get(src, 'logGroups');
  const logGroups: Record<string, string> = {};
  if (groupsRaw && typeof groupsRaw === 'object' && !Array.isArray(groupsRaw)) {
    for (const [alias, name] of Object.entries(groupsRaw as Record<string, unknown>)) {
      if (typeof name === 'string' && name.trim() !== '' && alias.trim() !== '') {
        logGroups[alias.trim()] = name.trim();
      }
    }
  }

  if (Object.keys(logGroups).length === 0) {
    return { ok: false, error: 'cloudwatch_log_groups_missing' };
  }

  return { ok: true, cloudwatch: { region, logGroups } };
}

/** Resolve alias or accept a full `/ecs/...` (or other) log group name. */
export function resolveLogGroupName(
  cfg: CloudWatchConfig,
  logGroup: string,
): { ok: true; name: string } | { ok: false; error: string } {
  const key = logGroup.trim();
  if (key === '') return { ok: false, error: 'log_group_required' };
  const byAlias = cfg.logGroups[key];
  if (byAlias) return { ok: true, name: byAlias };
  if (key.startsWith('/')) return { ok: true, name: key };
  const known = Object.keys(cfg.logGroups).join(', ');
  return {
    ok: false,
    error: `unknown_log_group_alias: ${key} (known: ${known})`,
  };
}
