import { describe, expect, it } from 'vitest';
import { ProjectSchema, SessionSchema } from '@jarvis/contracts';
import { createCoreStore } from './store.js';

const idA = '4f7d3a1e-9b2c-4e5f-8a6d-1c2b3a4d5e6f';
const idB = '11111111-2222-4333-8444-555555555555';

function project(id: string, root: string) {
  return ProjectSchema.parse({
    id,
    displayName: root,
    rootPath: `/tmp/${root}`,
    selectedAt: new Date().toISOString(),
  });
}

function session(id: string, projectId: string) {
  return SessionSchema.parse({
    id,
    projectId,
    startedAt: new Date().toISOString(),
    status: 'active',
  });
}

describe('working memory', () => {
  it('keeps turns in order so a follow-up has context', () => {
    const store = createCoreStore();
    store.appendChatTurn('¿Qué hace este proyecto?', 'Es un copiloto local.');
    store.appendChatTurn('¿Y qué más?', 'También indexa notas.');

    const history = store.chatHistory();
    expect(history.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(history[2]?.content).toBe('¿Y qué más?');
  });

  it('drops a turn that produced no reply', () => {
    const store = createCoreStore();
    store.appendChatTurn('cancelled before answering', '');
    expect(store.chatHistory()).toHaveLength(0);
  });

  it('can stage a user line before the assistant reply (voice)', () => {
    const store = createCoreStore();
    store.appendUserMessage('hey jarvis what is up');
    expect(store.chatHistory()).toEqual([
      { role: 'user', content: 'hey jarvis what is up' },
    ]);
    store.appendAssistantNotice('All systems nominal.');
    expect(store.chatHistory().map((m) => m.role)).toEqual(['user', 'assistant']);
    store.appendUserMessage('never answered');
    store.dropTrailingUnansweredUser();
    expect(store.chatHistory()).toHaveLength(2);
  });

  it('never leaks history across projects', () => {
    const store = createCoreStore();
    store.setProject(project(idA, 'a'), session(idA, idA));
    store.appendChatTurn('secret question about project a', 'answer');
    expect(store.chatHistory()).toHaveLength(2);

    store.setProject(project(idB, 'b'), session(idB, idB));
    expect(store.chatHistory()).toHaveLength(0);
  });

  it('keeps session working memory until clear / project switch', () => {
    const store = createCoreStore();
    store.setProject(project(idA, 'a'), session(idA, idA));
    store.updateSessionWorkingMemory((wm) => ({
      ...wm,
      jarvis: {
        entries: [
          {
            at: new Date().toISOString(),
            kind: 'dig_in',
            summary: 'Dig-in: chefs',
            body: 'Ana',
          },
        ],
      },
    }));
    expect(store.sessionWorkingMemory()?.jarvis.entries[0]?.summary).toMatch(/chefs/);
    store.clearChatHistory();
    expect(store.sessionWorkingMemory()).toBeUndefined();
  });

  it('keeps an attachment extract until chat or project reset', () => {
    const store = createCoreStore();
    store.rememberAttachmentBrief('### remito.pdf\nACME');
    expect(store.attachmentBrief()).toContain('ACME');
    store.clearChatHistory();
    expect(store.attachmentBrief()).toBeUndefined();
    store.rememberAttachmentBrief('### shot.png\nstamp');
    store.setProject(project(idA, 'a'), session(idA, idA));
    expect(store.attachmentBrief()).toBeUndefined();
  });

  it('clears on clearProject and on demand', () => {
    const store = createCoreStore();
    store.appendChatTurn('q', 'a');
    store.clearChatHistory();
    expect(store.chatHistory()).toHaveLength(0);

    store.appendChatTurn('q', 'a');
    store.clearProject();
    expect(store.chatHistory()).toHaveLength(0);
  });

  // History has to stay inside the model's context window.
  it('bounds history by turn count', () => {
    const store = createCoreStore();
    for (let i = 0; i < 40; i++) store.appendChatTurn(`q${String(i)}`, `a${String(i)}`);
    const history = store.chatHistory();
    expect(history.length).toBeLessThanOrEqual(32);
    // The most recent turn survives.
    expect(history.at(-1)?.content).toBe('a39');
  });

  it('bounds history by characters, dropping whole turns', () => {
    const store = createCoreStore();
    const big = 'x'.repeat(3_000);
    for (let i = 0; i < 8; i++) store.appendChatTurn(big, big);
    const history = store.chatHistory();
    const chars = history.reduce((sum, m) => sum + m.content.length, 0);
    expect(chars).toBeLessThanOrEqual(14_000);
    // Roles stay paired after trimming.
    expect(history.length % 2).toBe(0);
    expect(history[0]?.role).toBe('user');
  });
});
