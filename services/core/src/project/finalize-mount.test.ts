import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
  });
});
