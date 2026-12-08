import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PinnedSessions } from './PinnedSessions.js';

describe('PinnedSessions', () => {
  it('renders a compact recents control instead of an always-open list', () => {
    const html = renderToStaticMarkup(
      <PinnedSessions
        sessions={[
          {
            id: 'a',
            title: 'Consumer funnel',
            updatedAt: '2026-08-11T22:32:00.000Z',
            messageCount: 29,
          },
          {
            id: 'b',
            title: 'Sentry dig-in',
            updatedAt: '2026-08-11T21:00:00.000Z',
            messageCount: 4,
          },
        ]}
        activeId="a"
        onResume={vi.fn()}
        onForget={vi.fn()}
      />,
    );
    expect(html).toContain('pinned-sessions');
    expect(html).toContain('aria-label="Recents, 2 saved. Current: Consumer funnel"');
    expect(html).toContain('pinned-sessions-count');
    expect(html).toContain('Consumer funnel');
    expect(html).toContain('Sentry dig-in');
  });

  it('renders nothing when there are no pins', () => {
    const html = renderToStaticMarkup(
      <PinnedSessions sessions={[]} onResume={vi.fn()} onForget={vi.fn()} />,
    );
    expect(html).toBe('');
  });
});
