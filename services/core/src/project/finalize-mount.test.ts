import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';
import { createCoreStore } from '../store.js';
import { finalizeProjectMount } from './finalize-mount.js';

const leftovers: string[] = [];

afterEach(async () => {
  await Promise.all(
    leftovers.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('finalizeProjectMount', () => {
  it('loads playbook onto the store without requiring TTS or memory', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-finalize-'));
    leftovers.push(root);
    await writeFile(path.join(root, 'AGENTS.md'), '# Demo\n\nSDD workspace.\n', 'utf8');

    const store = createCoreStore();
    const project = ProjectSchema.parse({
      id: '11111111-1111-4111-8111-111111111111',
      displayName: 'demo',
      rootPath: root,
      selectedAt: new Date().toISOString(),
    });
    const session = SessionSchema.parse({
      id: '22222222-2222-4222-8222-222222222222',
      projectId: project.id,
      startedAt: new Date().toISOString(),
      status: 'active',
    });
    store.setProject(project, session);

    const result = await finalizeProjectMount(store, project, { speakCue: false });
    expect(result.summary.cache).toBe('built');
    expect(result.summary.briefPath).toBe('AGENTS.md');
    expect(result.readyCue).toMatch(/Project loaded|proyecto cargado/i);
    expect(store.playbook?.digest).toMatch(/SDD workspace/);
    await expect(readFile(path.join(root, '.jarvis', 'project.json'), 'utf8')).rejects.toMatchObject(
      { code: 'ENOENT' },
    );
  });

  it('pins sdd:true when specs/features exists and does not invent domain', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-finalize-sdd-'));
    leftovers.push(root);
    await mkdir(path.join(root, 'specs', 'features'), { recursive: true });
    await writeFile(path.join(root, 'AGENTS.md'), '# Demo\n', 'utf8');

    const store = createCoreStore();
    const project = ProjectSchema.parse({
      id: '11111111-1111-4111-8111-111111111111',
      displayName: 'demo',
      rootPath: root,
      selectedAt: new Date().toISOString(),
    });
    const session = SessionSchema.parse({
      id: '22222222-2222-4222-8222-222222222222',
      projectId: project.id,
      startedAt: new Date().toISOString(),
      status: 'active',
    });
    store.setProject(project, session);

    await finalizeProjectMount(store, project, { speakCue: false });
    const raw = JSON.parse(await readFile(path.join(root, '.jarvis', 'project.json'), 'utf8')) as {
      sdd?: boolean;
      domain?: string;
    };
    expect(raw.sdd).toBe(true);
    expect(raw.domain).toBeUndefined();
  });

  it('pins brainPath after a confident brain/ auto-mount', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-finalize-brain-'));
    leftovers.push(root);
    await mkdir(path.join(root, 'brain'), { recursive: true });
    await writeFile(path.join(root, 'brain', 'index.md'), '# vault\n', 'utf8');

    const store = createCoreStore();
    const project = ProjectSchema.parse({
      id: '11111111-1111-4111-8111-111111111111',
      displayName: 'demo',
      rootPath: root,
      selectedAt: new Date().toISOString(),
    });
    const session = SessionSchema.parse({
      id: '22222222-2222-4222-8222-222222222222',
      projectId: project.id,
      startedAt: new Date().toISOString(),
      status: 'active',
    });
    store.setProject(project, session);

    await finalizeProjectMount(store, project, { speakCue: false });
    const raw = JSON.parse(await readFile(path.join(root, '.jarvis', 'project.json'), 'utf8')) as {
      brainPath?: string;
    };
    expect(raw.brainPath).toBe('brain');
  });

  it('does not flip an explicit sdd:false', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'jarvis-finalize-off-'));
    leftovers.push(root);
    await mkdir(path.join(root, 'specs', 'features'), { recursive: true });
    await mkdir(path.join(root, '.jarvis'), { recursive: true });
    await writeFile(path.join(root, '.jarvis', 'project.json'), '{"sdd":false}\n', 'utf8');

    const store = createCoreStore();
    const project = ProjectSchema.parse({
      id: '11111111-1111-4111-8111-111111111111',
      displayName: 'demo',
      rootPath: root,
      selectedAt: new Date().toISOString(),
    });
    const session = SessionSchema.parse({
      id: '22222222-2222-4222-8222-222222222222',
      projectId: project.id,
      startedAt: new Date().toISOString(),
      status: 'active',
    });
    store.setProject(project, session);

    await finalizeProjectMount(store, project, { speakCue: false });
    expect(JSON.parse(await readFile(path.join(root, '.jarvis', 'project.json'), 'utf8'))).toEqual({
      sdd: false,
    });
  });
});
