import { describe, expect, it } from 'vitest';
import {
  appendAgentEntry,
  appendJarvisEntry,
  buildDelegateBriefEntry,
  buildDelegateResultEntry,
  buildDigInEntry,
  buildEpisodicFlushText,
  emptySessionWorkingMemory,
  formatAgentLaneForPrompt,
  formatJarvisLaneForPrompt,
  sessionWmHasWork,
} from './memory.js';

describe('session working memory', () => {
  it('builds dig_in from mongo_query tool results', () => {
    const entry = buildDigInEntry({
      userMessage: 'top 3 approved chefs',
      messages: [
        { role: 'user', content: 'top 3 approved chefs' },
        {
          role: 'tool',
          name: 'mongo_query',
          toolCallId: 'c1',
          content: JSON.stringify({
            docs: [
              { name: 'Ana', phone: '111' },
              { name: 'Bob', phone: '222' },
            ],
          }),
        },
      ],
    });
    expect(entry?.kind).toBe('dig_in');
    expect(entry?.body).toMatch(/Ana/);
    expect(entry?.body).toMatch(/mongo_query/);
  });

  it('skips turns with no dig-in tools', () => {
    expect(
      buildDigInEntry({
        userMessage: 'hello',
        messages: [{ role: 'assistant', content: 'Hi' }],
      }),
    ).toBeUndefined();
  });

  it('keeps agent lanes isolated in formatters', () => {
    let wm = emptySessionWorkingMemory('s1');
    const brief = buildDelegateBriefEntry({
      agentId: 'discovery',
      goal: 'Find 10 chefs',
      context: 'professional approved',
      jobId: 'j1',
    });
    wm = appendAgentEntry(wm, 'discovery', brief.agent);
    wm = appendJarvisEntry(wm, brief.jarvisNote);
    const coding = buildDelegateResultEntry({
      agentId: 'coding',
      goal: 'patch',
      summary: 'done',
      jobId: 'j2',
    });
    wm = appendAgentEntry(wm, 'coding', coding.agent);
    wm = appendJarvisEntry(wm, coding.jarvisMirror);

    const discoveryPrompt = formatAgentLaneForPrompt(wm, 'discovery');
    expect(discoveryPrompt).toContain('Find 10 chefs');
    expect(discoveryPrompt).toMatch(/do not see the user/);
    expect(discoveryPrompt).not.toContain('coding →');
    expect(discoveryPrompt).not.toMatch(/Result: done/);

    const jarvisPrompt = formatJarvisLaneForPrompt(wm);
    expect(jarvisPrompt).toContain('Delegated discovery');
    expect(jarvisPrompt).toContain('coding →');
  });

  it('drops oldest entries when over budget', () => {
    let wm = emptySessionWorkingMemory('s1');
    for (let i = 0; i < 40; i++) {
      wm = appendJarvisEntry(wm, {
        kind: 'note',
        summary: `note ${String(i)}`,
        body: 'x'.repeat(500),
      });
    }
    expect(wm.jarvis.entries.length).toBeLessThan(40);
    expect(wm.jarvis.entries.at(-1)?.summary).toBe('note 39');
    expect(sessionWmHasWork(wm)).toBe(true);
  });

  it('builds episodic flush from jarvis lane', () => {
    let wm = emptySessionWorkingMemory('s1');
    wm = appendJarvisEntry(wm, {
      kind: 'dig_in',
      summary: 'Dig-in: top chefs',
      body: 'mongo_query: Ana Bob',
    });
    const text = buildEpisodicFlushText({
      wm,
      history: [
        { role: 'user', content: 'top chefs' },
        { role: 'assistant', content: 'Ana and Bob' },
      ],
    });
    expect(text).toMatch(/Prior chat session/);
    expect(text).toMatch(/top chefs/);
  });
});
