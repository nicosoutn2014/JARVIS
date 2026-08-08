import { describe, expect, it } from 'vitest';
import {
  resolveCloudWatchConfig,
  resolveLogGroupName,
} from './cloudwatch-config.js';
import { ProjectStatsConfigSchema, type ProjectStatsConfig } from '../config.js';

function cfg(sources: ProjectStatsConfig['sources']): ProjectStatsConfig {
  return ProjectStatsConfigSchema.parse({
    profile: 'clicknchef',
    sources,
  });
}

describe('resolveCloudWatchConfig', () => {
  it('reads region and log group aliases', () => {
    const r = resolveCloudWatchConfig(
      cfg({
        cloudwatch: {
          region: 'us-east-1',
          logGroups: {
            api: '/ecs/clicknchef-clicknchef-api',
            mp: '/ecs/clicknchef-mp-integration',
          },
        },
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.cloudwatch.region).toBe('us-east-1');
    expect(r.cloudwatch.logGroups.api).toBe('/ecs/clicknchef-clicknchef-api');
    expect(resolveLogGroupName(r.cloudwatch, 'api').ok).toBe(true);
    expect(resolveLogGroupName(r.cloudwatch, '/ecs/custom').ok).toBe(true);
    expect(resolveLogGroupName(r.cloudwatch, 'nope').ok).toBe(false);
  });

  it('fails when logGroups missing', () => {
    const r = resolveCloudWatchConfig(cfg({ cloudwatch: { region: 'us-east-1' } }));
    expect(r.ok).toBe(false);
  });
});
