import type { ChatMessage } from '@jarvis/contracts';
import { describe, expect, it } from 'vitest';
import {
  compactMessages,
  createFoldState,
  estimateChars,
  FOLDED_MARKER,
  findToolRounds,
  isFoldedBlock,
  perResultCap,
} from './context-budget.js';

function profile(maxContextChars: number): Parameters<typeof perResultCap>[0] {
  return { maxContextChars } as Parameters<typeof perResultCap>[0];
}

/** One assistant(tool_calls) + its tool replies. */
function round(n: number, payload: string): ChatMessage[] {
  return [
    {
      role: 'assistant',
      content: '',
      toolCalls: [{ id: `call-${String(n)}`, name: `tool_${String(n)}`, arguments: { n } }],
    },
    { role: 'tool', content: payload, toolCallId: `call-${String(n)}`, name: `tool_${String(n)}` },
  ];
}

function transcript(rounds: number, payloadChars = 4_000): ChatMessage[] {
  const out: ChatMessage[] = [
    { role: 'system', content: 'system prompt' },
    { role: 'system', content: 'project context' },
    { role: 'user', content: 'why is booking B123 stuck?' },
  ];
  for (let i = 0; i < rounds; i++) {
    out.push(...round(i, `result-${String(i)}-${'x'.repeat(payloadChars)}`));
  }
  return out;
}

/** Every `tool` message must be reachable from a preceding assistant tool_call. */
function orphanToolMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  const orphans: ChatMessage[] = [];
  let open = new Set<string>();
  for (const m of messages) {
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      open = new Set(m.toolCalls.map((c) => c.id));
      continue;
    }
    if (m.role === 'tool') {
      if (m.toolCallId === undefined || !open.has(m.toolCallId)) orphans.push(m);
      continue;
    }
    open = new Set();
  }
  return orphans;
}

describe('perResultCap', () => {
  it('caps one result to a third of the window, not the whole window', () => {
    expect(perResultCap(profile(48_000))).toBe(16_000);
    expect(perResultCap(profile(14_000))).toBe(4_666);
  });

  it('keeps a floor so small profiles still get usable evidence', () => {
    expect(perResultCap(profile(3_000))).toBe(2_000);
  });
});

describe('estimateChars', () => {
  it('counts content and tool call arguments', () => {
    const chars = estimateChars([
      { role: 'user', content: 'abcde' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'n', arguments: {} }] },
    ]);
    expect(chars).toBeGreaterThan(5);
  });
});

describe('findToolRounds', () => {
  it('pairs each assistant tool_calls message with its tool replies', () => {
    const rounds = findToolRounds(transcript(3, 10));
    expect(rounds).toHaveLength(3);
    expect(rounds[0]!.findings[0]!.name).toBe('tool_0');
  });
});

describe('compactMessages', () => {
  it('leaves the transcript alone while under budget', () => {
    const messages = transcript(2, 100);
    const result = compactMessages(messages, { budget: 100_000, state: createFoldState() });
    expect(result.compactedRounds).toBe(0);
    expect(result.messages).toEqual(messages);
  });

  it('never leaves an orphan tool message behind', () => {
    const messages = transcript(10);
    const result = compactMessages(messages, { budget: 12_000, state: createFoldState() });
    expect(result.compactedRounds).toBeGreaterThan(0);
    expect(orphanToolMessages(result.messages)).toEqual([]);
  });

  it('keeps the system prelude and the last three rounds verbatim', () => {
    const messages = transcript(10);
    const result = compactMessages(messages, { budget: 12_000, state: createFoldState() });

    expect(result.messages[0]).toEqual({ role: 'system', content: 'system prompt' });
    expect(result.messages[1]).toEqual({ role: 'system', content: 'project context' });
    expect(result.messages[2]!.role).toBe('user');

    const tail = result.messages.slice(-6);
    expect(tail).toEqual([
      ...round(7, `result-7-${'x'.repeat(4_000)}`),
      ...round(8, `result-8-${'x'.repeat(4_000)}`),
      ...round(9, `result-9-${'x'.repeat(4_000)}`),
    ]);
  });

  it('folds the older rounds into a single marked system block', () => {
    const messages = transcript(10);
    const result = compactMessages(messages, {
      budget: 12_000,
      state: createFoldState(),
      maxFoldedChars: 10_000,
    });
    const folded = result.messages.filter((m) => isFoldedBlock(m));
    expect(folded).toHaveLength(1);
    expect(folded[0]!.name).toBe(FOLDED_MARKER);
    expect(folded[0]!.content).toMatch(/Findings so far/);
    // Rounds 0..6 fold; 7..9 stay verbatim.
    expect(folded[0]!.content).toContain('tool_0');
    expect(folded[0]!.content).toContain('tool_6');
    expect(folded[0]!.content).not.toContain('tool_7');
    expect(result.compactedRounds).toBe(7);
  });

  it('drops the oldest findings first when the block hits its ceiling', () => {
    const result = compactMessages(transcript(10), {
      budget: 12_000,
      state: createFoldState(),
      maxFoldedChars: 1_200,
    });
    const folded = result.messages.find((m) => isFoldedBlock(m))!;
    expect(folded.content).not.toContain('tool_0');
    expect(folded.content).toContain('tool_6');
  });

  it('brings the transcript back under budget', () => {
    const messages = transcript(10);
    const before = estimateChars(messages);
    const result = compactMessages(messages, { budget: 20_000, state: createFoldState() });
    expect(estimateChars(result.messages)).toBeLessThan(before);
  });

  it('replaces the previous block instead of stacking a second one', () => {
    const state = createFoldState();
    let messages = compactMessages(transcript(10), { budget: 12_000, state }).messages;
    messages = [
      ...messages,
      ...round(10, `result-10-${'x'.repeat(4_000)}`),
      ...round(11, `result-11-${'x'.repeat(4_000)}`),
    ];

    const second = compactMessages(messages, { budget: 12_000, state });
    expect(second.compactedRounds).toBeGreaterThan(0);
    expect(second.messages.filter((m) => isFoldedBlock(m))).toHaveLength(1);
    expect(orphanToolMessages(second.messages)).toEqual([]);
  });

  it('caps the folded block so it cannot grow without bound', () => {
    const state = createFoldState();
    const result = compactMessages(transcript(30), {
      budget: 12_000,
      state,
      maxFoldedChars: 1_500,
    });
    const folded = result.messages.find((m) => isFoldedBlock(m))!;
    expect(folded.content.length).toBeLessThanOrEqual(2_000);
  });

  it('does nothing when every round is inside keepRounds', () => {
    const messages = transcript(2);
    const result = compactMessages(messages, { budget: 10, state: createFoldState() });
    expect(result.compactedRounds).toBe(0);
  });
});
