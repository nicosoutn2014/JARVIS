import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatsHud } from './StatsHud.js';

describe('StatsHud', () => {
  it('renders dismissible KPI cards', () => {
    const html = renderToStaticMarkup(
      <StatsHud
        cards={[
          {
            id: 'bookings.created.day',
            title: 'Bookings today',
            kind: 'kpi',
            value: 4,
            severity: 'ok',
            order: 0,
          },
        ]}
        focusedId={null}
        onDismiss={() => undefined}
        onClear={() => undefined}
        onFocus={() => undefined}
        onUnfocus={() => undefined}
      />,
    );
    expect(html).toContain('Bookings today');
    expect(html).toContain('Clear HUD');
    expect(html).toContain('stats-hud-card');
  });

  it('renders labeled chart axes for week bars', () => {
    const html = renderToStaticMarkup(
      <StatsHud
        cards={[
          {
            id: 'bookings.created.week',
            title: 'Bookings week',
            kind: 'bars',
            density: 'chart',
            value: 7,
            severity: 'ok',
            order: 0,
            chart: {
              labels: ['L', 'M', 'X', 'J', 'V', 'S', 'D'],
              values: [1, 2, 0, 1, 1, 1, 1],
            },
          },
        ]}
        focusedId={null}
        onDismiss={() => undefined}
        onClear={() => undefined}
        onFocus={() => undefined}
        onUnfocus={() => undefined}
      />,
    );
    expect(html).toContain('stats-hud-chart');
    expect(html).toContain('>L</text>');
    expect(html).toContain('>D</text>');
    expect(html).toContain('data-density="chart"');
  });

  it('renders focused card and backdrop', () => {
    const html = renderToStaticMarkup(
      <StatsHud
        cards={[
          {
            id: 'bookings.created.week',
            title: 'Bookings week',
            kind: 'kpi',
            value: 7,
            severity: 'ok',
            order: 0,
          },
          {
            id: 'app.downloads.delta.week',
            title: 'Downloads week',
            kind: 'kpi',
            value: 12,
            severity: 'ok',
            order: 1,
          },
        ]}
        focusedId="bookings.created.week"
        onDismiss={() => undefined}
        onClear={() => undefined}
        onFocus={() => undefined}
        onUnfocus={() => undefined}
      />,
    );
    expect(html).toContain('stats-hud-backdrop');
    expect(html).toContain('stats-hud-card-focused');
    expect(html).toContain('data-dimmed="1"');
    expect(html).toContain('data-focused="1"');
  });
});
