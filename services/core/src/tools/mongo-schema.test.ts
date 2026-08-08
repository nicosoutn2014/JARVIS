import { describe, expect, it, vi } from 'vitest';
import { mkdir, writeFile, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ObjectId } from 'mongodb';
import { ProjectSchema } from '@jarvis/contracts';
import { canonicalizeRoot } from '@jarvis/project-sandbox';
import { secretsPathForProject } from '../stats/paths.js';
import {
  createMongoSchemaTool,
  inferFieldType,
  sampleFields,
} from './mongo-schema.js';
import type { CoreStore } from '../store.js';

describe('mongo_schema helpers', () => {
  it('infers common types and redacts secret keys', () => {
    expect(inferFieldType(null)).toBe('null');
    expect(inferFieldType(new ObjectId())).toBe('ObjectId');
    expect(inferFieldType(new Date())).toBe('date');
    expect(sampleFields({ email: 'a@b.c', password: 'x', nested: { a: 1 } })).toEqual([
      { key: 'email', type: 'string' },
      { key: 'password', type: 'redacted' },
      { key: 'nested', type: 'object' },
      { key: 'nested.a', type: 'int' },
    ]);
  });

  it('flattens nested bio.dishes style paths', () => {
    const fields = sampleFields({
      userId: new ObjectId(),
      bio: {
        dishes: [new ObjectId(), new ObjectId()],
        about: 'hi',
      },
    });
    expect(fields).toEqual(
      expect.arrayContaining([
        { key: 'userId', type: 'ObjectId' },
        { key: 'bio', type: 'object' },
        { key: 'bio.about', type: 'string' },
        { key: 'bio.dishes', type: 'array<ObjectId>' },
      ]),
    );
  });
});

describe('mongo_schema tool', () => {
  it('lists collections and samples fields with injected client', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-mongo-s-'));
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

    const close = vi.fn(async () => undefined);
    const listToArray = vi.fn(async () => [{ name: 'users' }, { name: 'bookings' }]);
    const findOne = vi.fn(async () => ({
      _id: new ObjectId(),
      email: 'a@b.c',
      password: 'secret',
      createdAt: new Date(),
    }));
    const connect = vi.fn(async () => ({
      db: () => ({
        listCollections: () => ({ toArray: listToArray }),
        collection: () => ({ findOne }),
      }),
      close,
    }));

    const tool = createMongoSchemaTool({ connect: connect as never });
    const now = new Date().toISOString();
    const project = ProjectSchema.parse({
      id: '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f',
      displayName: 'fixture',
      rootPath: projectRoot,
      createdAt: now,
      selectedAt: now,
    });
    const ctx = {
      project,
      sessionId: 's1',
      store: {} as CoreStore,
      signal: AbortSignal.timeout(10_000),
    };

    const listed = await tool.execute({ action: 'list_collections' }, ctx);
    expect(listed.ok).toBe(true);
    expect(listed.collections).toEqual(['bookings', 'users']);
    expect(close).toHaveBeenCalled();

    const sampled = await tool.execute(
      { action: 'sample', collection: 'users' },
      ctx,
    );
    expect(sampled.ok).toBe(true);
    expect(sampled.fields.some((f) => f.key === 'email' && f.type === 'string')).toBe(
      true,
    );
    expect(sampled.fields.find((f) => f.key === 'password')?.type).toBe('redacted');
  });
});
