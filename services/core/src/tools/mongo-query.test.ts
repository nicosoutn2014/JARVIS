import { describe, expect, it, vi } from 'vitest';
import { mkdir, writeFile, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProjectSchema } from '@jarvis/contracts';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { secretsPathForProject } from '../stats/paths.js';
import {
  assertReadOnlyPipeline,
  createMongoQueryTool,
  previewMongoQuery,
} from './mongo-query.js';
import type { CoreStore } from '../store.js';

describe('previewMongoQuery', () => {
  it('summarizes action, collection, sort, and limit', () => {
    expect(
      previewMongoQuery({
        action: 'find',
        collection: 'bookings',
        sort: { createdAt: -1 },
        limit: 1,
        filter: {},
      }),
    ).toBe('find bookings · sort createdAt:-1 · limit 1 · with filter');
  });
});

describe('assertReadOnlyPipeline', () => {
  it('allows match / group / project', () => {
    expect(() =>
      assertReadOnlyPipeline([{ $match: { a: 1 } }, { $group: { _id: '$x' } }]),
    ).not.toThrow();
  });

  it('rejects $out and $merge', () => {
    expect(() => assertReadOnlyPipeline([{ $out: 'other' }])).toThrow(
      /pipeline_write_forbidden: \$out/,
    );
    expect(() => assertReadOnlyPipeline([{ $merge: { into: 'x' } }])).toThrow(
      /pipeline_write_forbidden: \$merge/,
    );
  });
});

describe('mongo_query tool', () => {
  it('counts with injected client and redacts URI on failure', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-mongo-q-'));
    const projectRoot = await canonicalizeRoot(root);
    await mkdir(path.join(projectRoot, '.jarvis'), { recursive: true });
    await writeFile(
      path.join(projectRoot, '.jarvis', 'stats.json'),
      JSON.stringify({
        profile: 'clicknchef',
        sources: { mongo: { env: 'CLICKNCHEF_MONGO_URI', db: 'clicknchef' } },
      }),
      'utf8',
    );

    const secretsFile = secretsPathForProject(projectRoot);
    await mkdir(path.dirname(secretsFile), { recursive: true });
    await writeFile(
      secretsFile,
      'CLICKNCHEF_MONGO_URI=mongodb+srv://user:supersecret@host/db\n',
      'utf8',
    );

    const countDocuments = vi.fn(async () => 42);
    const close = vi.fn(async () => undefined);
    const sort = vi.fn();
    const limit = vi.fn();
    const toArray = vi.fn(async () => [{ _id: '1', createdAt: '2026-08-05' }]);
    const cursor = {
      sort: (...args: unknown[]) => {
        sort(...args);
        return cursor;
      },
      limit: (...args: unknown[]) => {
        limit(...args);
        return cursor;
      },
      toArray,
    };
    const connect = vi.fn(async () => ({
      db: () => ({
        collection: () => ({
          countDocuments,
          find: () => cursor,
          aggregate: () => ({ toArray: async () => [{ n: 1 }] }),
        }),
      }),
      close,
    }));

    const tool = createMongoQueryTool({ connect: connect as never });
    const now = new Date().toISOString();
    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'fixture',
      rootPath: projectRoot,
      createdAt: now,
      selectedAt: now,
    });

    const out = await tool.execute(
      { action: 'count', collection: 'chefs', filter: { active: true }, limit: 20 },
      {
        project,
        sessionId: 's1',
        store: {} as CoreStore,
        signal: AbortSignal.timeout(10_000),
      },
    );

    expect(out.ok).toBe(true);
    expect(out.count).toBe(42);
    expect(out.spokenHint).toMatch(/42/);
    expect(countDocuments).toHaveBeenCalled();
    expect(close).toHaveBeenCalled();

    const bad = createMongoQueryTool({
      connect: async () => {
        throw new Error('fail mongodb+srv://user:supersecret@host/db boom');
      },
    });
    const errOut = await bad.execute(
      { action: 'count', collection: 'chefs', limit: 20 },
      {
        project,
        sessionId: 's1',
        store: {} as CoreStore,
        signal: AbortSignal.timeout(5_000),
      },
    );
    expect(errOut.ok).toBe(false);
    expect(errOut.error).not.toMatch(/supersecret/);
    expect(errOut.error).toMatch(/mongodb:\/\/\*\*\*/);

    const latest = await tool.execute(
      {
        action: 'find',
        collection: 'bookings',
        sort: { createdAt: -1 },
        limit: 1,
      },
      {
        project,
        sessionId: 's1',
        store: {} as CoreStore,
        signal: AbortSignal.timeout(10_000),
      },
    );
    expect(latest.ok).toBe(true);
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(limit).toHaveBeenCalledWith(1);
    expect(toArray).toHaveBeenCalled();
  });
});
