import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearAgentPromptCache,
  loadAgentPrompt,
  loadClicknchefDomainOrientation,
  shouldAttachClicknchefDomain,
} from './load.js';

const previous = process.env['JARVIS_AGENTS_DIR'];

afterEach(() => {
  clearAgentPromptCache();
  if (previous === undefined) delete process.env['JARVIS_AGENTS_DIR'];
  else process.env['JARVIS_AGENTS_DIR'] = previous;
});

async function agentsDirWith(id: string, contents: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-agents-'));
  await mkdir(path.join(dir, id), { recursive: true });
  await writeFile(path.join(dir, id, 'system.md'), contents, 'utf8');
  return dir;
}

describe('loadAgentPrompt', () => {
  it('loads the real jarvis prompt from the repo', () => {
    const prompt = loadAgentPrompt('jarvis');
    expect(prompt.id).toBe('jarvis');
    expect(prompt.version).toBeGreaterThanOrEqual(1);
    // The untrusted-data rule is a security property of this prompt.
    expect(prompt.body).toMatch(/untrusted DATA/);
    expect(prompt.body).toMatch(/CANNOT approve permissions/);
    expect(prompt.body).toMatch(/CloudWatch/);
    expect(prompt.body).toMatch(/mongo_schema/);
    expect(prompt.body).toMatch(/data\.output/);
    // Domain pack is project-scoped — not baked into every prompt.
    expect(prompt.body).not.toMatch(/UTC instants/);
  });

  it('keeps ClickNChef orientation off the generic stats prompt', () => {
    const prompt = loadAgentPrompt('stats');
    expect(prompt.id).toBe('stats');
    expect(prompt.body).not.toMatch(/UTC instants/);
    expect(prompt.body).toMatch(/CloudWatch/);
  });

  it('loads the ClickNChef pack and attaches it only to matching projects', async () => {
    expect(loadClicknchefDomainOrientation()).toMatch(/UTC instants/);
    expect(
      await shouldAttachClicknchefDomain({
        displayName: 'other-app',
        rootPath: '/tmp/other-app',
      }),
    ).toBe(false);
    expect(
      await shouldAttachClicknchefDomain({
        displayName: 'clicknchef-workspace',
        rootPath: '/tmp/anything',
      }),
    ).toBe(true);

    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-domain-'));
    await mkdir(path.join(dir, '.jarvis'), { recursive: true });
    await writeFile(
      path.join(dir, '.jarvis', 'project.json'),
      '{"domain":"clicknchef"}\n',
      'utf8',
    );
    expect(
      await shouldAttachClicknchefDomain({ displayName: 'workspace', rootPath: dir }),
    ).toBe(true);
  });

  it('parses frontmatter and body', async () => {
    process.env['JARVIS_AGENTS_DIR'] = await agentsDirWith(
      'tester',
      '---\nid: tester\nversion: 3\nupdated: 2026-07-30\n---\n\nBe a tester.\n',
    );
    const prompt = loadAgentPrompt('tester');
    expect(prompt.version).toBe(3);
    expect(prompt.updated).toBe('2026-07-30');
    expect(prompt.body).toBe('Be a tester.');
  });

  // A prompt that fails to load must not degrade into an agent with no rules.
  it('throws on a missing prompt', async () => {
    process.env['JARVIS_AGENTS_DIR'] = await mkdtemp(path.join(os.tmpdir(), 'jarvis-empty-'));
    expect(() => loadAgentPrompt('nope')).toThrow(/Missing agent prompt/);
  });

  it('throws when the id does not match the directory', async () => {
    process.env['JARVIS_AGENTS_DIR'] = await agentsDirWith(
      'mismatch',
      '---\nid: something-else\nversion: 1\n---\n\nBody.\n',
    );
    expect(() => loadAgentPrompt('mismatch')).toThrow(/does not match directory/);
  });

  it('throws on a missing or invalid version', async () => {
    process.env['JARVIS_AGENTS_DIR'] = await agentsDirWith(
      'noversion',
      '---\nid: noversion\n---\n\nBody.\n',
    );
    expect(() => loadAgentPrompt('noversion')).toThrow(/version must be a positive integer/);
  });

  it('throws on an empty body', async () => {
    process.env['JARVIS_AGENTS_DIR'] = await agentsDirWith(
      'emptybody',
      '---\nid: emptybody\nversion: 1\n---\n\n',
    );
    expect(() => loadAgentPrompt('emptybody')).toThrow(/empty prompt body/);
  });
});
