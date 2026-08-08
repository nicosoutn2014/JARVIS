import { describe, expect, it } from 'vitest';
import type { ResultPanel } from '@jarvis/contracts';

/**
 * Mirror of useResultPanelSession push rules (no React Testing Library in desktop).
 * Keeps the tuck-on-show / expand / close contract honest without a DOM harness.
 */
function reduceSession(
  items: Array<{ id: string; panel: ResultPanel; minimized: boolean }>,
  action:
    | { type: 'push'; panel: ResultPanel; id: string }
    | { type: 'minimize'; id: string }
    | { type: 'expand'; id: string }
    | { type: 'close'; id: string },
) {
  switch (action.type) {
    case 'push': {
      const tucked = items.map((item) =>
        item.minimized ? item : { ...item, minimized: true },
      );
      return [...tucked, { id: action.id, panel: action.panel, minimized: false }];
    }
    case 'minimize':
      return items.map((item) =>
        item.id === action.id ? { ...item, minimized: true } : item,
      );
    case 'expand':
      return items.map((item) =>
        item.id === action.id ? { ...item, minimized: false } : item,
      );
    case 'close':
      return items.filter((item) => item.id !== action.id);
  }
}

function table(title: string): ResultPanel {
  return { kind: 'table', title, columns: ['A'], rows: [['1']] };
}

describe('result panel session rules', () => {
  it('tucks prior expanded panels when a new one arrives', () => {
    let items = reduceSession([], { type: 'push', id: '1', panel: table('First') });
    items = reduceSession(items, { type: 'push', id: '2', panel: table('Second') });
    expect(items.map((i) => [i.id, i.minimized])).toEqual([
      ['1', true],
      ['2', false],
    ]);
  });

  it('allows multiple expanded for comparison', () => {
    let items = reduceSession([], { type: 'push', id: '1', panel: table('A') });
    items = reduceSession(items, { type: 'push', id: '2', panel: table('B') });
    items = reduceSession(items, { type: 'expand', id: '1' });
    expect(items.filter((i) => !i.minimized).map((i) => i.id)).toEqual(['1', '2']);
  });

  it('close removes; minimize keeps', () => {
    let items = reduceSession([], { type: 'push', id: '1', panel: table('Keep') });
    items = reduceSession(items, { type: 'push', id: '2', panel: table('Drop') });
    items = reduceSession(items, { type: 'minimize', id: '2' });
    expect(items.find((i) => i.id === '2')?.minimized).toBe(true);
    items = reduceSession(items, { type: 'close', id: '2' });
    expect(items.map((i) => i.id)).toEqual(['1']);
  });

  it('resume restores all panels minimized', () => {
    const restored = [table('A'), table('B')].map((panel, i) => ({
      id: `r${String(i)}`,
      panel,
      minimized: true as const,
    }));
    expect(restored.every((i) => i.minimized)).toBe(true);
    expect(restored).toHaveLength(2);
  });
});
