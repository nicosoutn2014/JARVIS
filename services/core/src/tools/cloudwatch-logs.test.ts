import { describe, expect, it, vi } from 'vitest';
import { mkdir, writeFile, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProjectSchema } from '@jarvis/contracts';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { createCloudwatchLogsTool } from './cloudwatch-logs.js';
import type { CoreStore } from '../store.js';

describe('cloudwatch_logs tool', () => {
  it('filters via injected client', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-cw-'));
    const projectRoot = await canonicalizeRoot(root);
    await mkdir(path.join(projectRoot, '.jarvis'), { recursive: true });
    await writeFile(
      path.join(projectRoot, '.jarvis', 'stats.json'),
      JSON.stringify({
        profile: 'clicknchef',
        sources: {
          cloudwatch: {
            region: 'us-east-1',
            logGroups: { api: '/ecs/clicknchef-clicknchef-api' },
          },
        },
      }),
      'utf8',
    );

    const send = vi.fn(async (cmd: { constructor: { name: string } }) => {
      if (cmd.constructor.name === 'FilterLogEventsCommand') {
        return {
          events: [
            {
              timestamp: Date.parse('2026-08-04T12:00:00.000Z'),
              message: '{"msg":"request completed","req":{"url":"/api/v1/x"}}',
              logStreamName: 'ecs/api/abc',
            },
          ],
        };
      }
      throw new Error(`unexpected ${cmd.constructor.name}`);
    });

    const tool = createCloudwatchLogsTool({
      clientFactory: () => ({ send }) as never,
    });
    const now = new Date().toISOString();
    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'fixture',
      rootPath: projectRoot,
      createdAt: now,
      selectedAt: now,
    });

    const out = await tool.execute(
      {
        action: 'filter',
        logGroup: 'api',
        filterPattern: '"request completed"',
        windowMinutes: 60,
        limit: 20,
      },
      {
        project,
        sessionId: 's1',
        store: {} as CoreStore,
        signal: AbortSignal.timeout(10_000),
      },
    );

    expect(out.ok).toBe(true);
    expect(out.events).toHaveLength(1);
    expect(out.logGroup).toBe('/ecs/clicknchef-clicknchef-api');
    expect(send).toHaveBeenCalled();
  });

  it('runs insights with poll to Complete', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-cw-i-'));
    const projectRoot = await canonicalizeRoot(root);
    await mkdir(path.join(projectRoot, '.jarvis'), { recursive: true });
    await writeFile(
      path.join(projectRoot, '.jarvis', 'stats.json'),
      JSON.stringify({
        profile: 'clicknchef',
        sources: {
          cloudwatch: {
            region: 'us-east-1',
            logGroups: { api: '/ecs/clicknchef-clicknchef-api' },
          },
        },
      }),
      'utf8',
    );

    let polls = 0;
    const send = vi.fn(async (cmd: { constructor: { name: string } }) => {
      if (cmd.constructor.name === 'StartQueryCommand') {
        return { queryId: 'q-1' };
      }
      if (cmd.constructor.name === 'GetQueryResultsCommand') {
        polls += 1;
        if (polls < 2) return { status: 'Running' };
        return {
          status: 'Complete',
          results: [[{ field: 'userId', value: 'abc' }, { field: 'count', value: '3' }]],
        };
      }
      throw new Error(`unexpected ${cmd.constructor.name}`);
    });

    const tool = createCloudwatchLogsTool({
      clientFactory: () => ({ send }) as never,
    });
    const now = new Date().toISOString();
    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'fixture',
      rootPath: projectRoot,
      createdAt: now,
      selectedAt: now,
    });

    const out = await tool.execute(
      {
        action: 'insights',
        logGroup: 'api',
        query: 'fields @timestamp | limit 10',
        windowMinutes: 1440,
        limit: 20,
      },
      {
        project,
        sessionId: 's1',
        store: {} as CoreStore,
        signal: AbortSignal.timeout(10_000),
      },
    );

    expect(out.ok).toBe(true);
    expect(out.rows).toEqual([{ userId: 'abc', count: '3' }]);
  });
});
