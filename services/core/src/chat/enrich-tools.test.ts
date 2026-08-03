import { describe, expect, it } from 'vitest';
import { expandBrainSearchOutput, expandSearchTextOutput } from './enrich-tools.js';

describe('expandBrainSearchOutput', () => {
  it('attaches note bodies and an answer instruction', () => {
    const json = expandBrainSearchOutput(
      {
        hits: [
          { id: 'concepts/Cancellation-Policy.md', path: 'concepts/Cancellation-Policy.md', title: 'Cancellation-Policy' },
          { id: 'b', path: 'b.md', title: 'B' },
        ],
      },
      (id) => (id.startsWith('concepts') ? '# Policy\n\n48h window; 50% refund.\n'.repeat(3) : 'other'),
    );
    const parsed = JSON.parse(json) as {
      notes: Array<{ body: string; path: string }>;
      instruction: string;
    };
    expect(parsed.notes).toHaveLength(2);
    expect(parsed.notes[0]?.body).toMatch(/48h/);
    expect(parsed.instruction).toMatch(/concrete facts/i);
  });
});

describe('expandSearchTextOutput', () => {
  it('reads unique top files from matches', () => {
    const json = expandSearchTextOutput(
      {
        query: 'TODO',
        matches: [
          { path: 'apps/rn/Foo.tsx', line: 10, text: '// TODO bug' },
          { path: 'apps/rn/Foo.tsx', line: 20, text: '// TODO again' },
          { path: 'apps/rn/Bar.tsx', line: 1, text: 'crash' },
        ],
      },
      (p) => `file:${p}`,
    );
    const parsed = JSON.parse(json) as { files: Array<{ path: string; content: string }> };
    expect(parsed.files).toHaveLength(2);
    expect(parsed.files[0]?.content).toBe('file:apps/rn/Foo.tsx');
  });
});
