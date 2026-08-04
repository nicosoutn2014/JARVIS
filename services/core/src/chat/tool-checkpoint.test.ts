import { describe, expect, it } from 'vitest';
import { buildToolRoundCheckpoint } from './tool-checkpoint.js';

describe('buildToolRoundCheckpoint', () => {
  it('summarizes tool findings for the next turn', () => {
    const text = buildToolRoundCheckpoint({
      userMessage: 'Why is booking B123 stuck?',
      maxRounds: 48,
      messages: [
        { role: 'user', content: 'Why is booking B123 stuck?' },
        {
          role: 'tool',
          name: 'mongo_query',
          content: JSON.stringify({ ok: true, docs: [{ _id: 'B123', status: 'pending' }] }),
        },
        {
          role: 'tool',
          name: 'sentry_issues',
          content: JSON.stringify({ ok: true, issues: [{ id: 'REACT-1' }] }),
        },
      ],
    });
    expect(text).toMatch(/tool budget \(48 rounds\)/i);
    expect(text).toMatch(/continue/i);
    expect(text).toContain('booking B123');
    expect(text).toContain('mongo_query');
    expect(text).toContain('pending');
    expect(text).toContain('sentry_issues');
  });

  it('handles a turn with no tool results', () => {
    const text = buildToolRoundCheckpoint({
      userMessage: 'dig in',
      maxRounds: 10,
      messages: [{ role: 'user', content: 'dig in' }],
    });
    expect(text).toMatch(/No tool findings/i);
  });

  it('prefers newer findings when over budget', () => {
    const messages = Array.from({ length: 20 }, (_, i) => ({
      role: 'tool' as const,
      name: `tool_${String(i)}`,
      content: `result-${String(i)}-${'x'.repeat(200)}`,
    }));
    const text = buildToolRoundCheckpoint({
      userMessage: 'q',
      maxRounds: 48,
      maxChars: 1_200,
      messages,
    });
    expect(text).toContain('tool_19');
    expect(text).toMatch(/omitted for size/i);
  });
});
