import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ResultPanelHud } from './ResultPanelHud.js';
import type { SessionResultItem } from './useResultPanelSession.js';

const expanded: SessionResultItem = {
  id: 'p1',
  minimized: false,
  panel: {
    kind: 'table',
    title: 'Top chefs',
    columns: ['Chef', 'City'],
    rows: [['Ana', 'Tigre']],
  },
};

describe('ResultPanelHud', () => {
  it('renders expanded dock with minimize and close', () => {
    const html = renderToStaticMarkup(
      <ResultPanelHud
        items={[expanded]}
        onMinimize={() => undefined}
        onExpand={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('Top chefs');
    expect(html).toContain('Ana');
    expect(html).toContain('Minimize Top chefs');
    expect(html).toContain('Close Top chefs');
    expect(html).toContain('result-panel-dock');
    expect(html).toContain('data-focus="1"');
    expect(html).toContain('result-panel-tabs');
  });

  it('renders minimized chip on the orbit', () => {
    const html = renderToStaticMarkup(
      <ResultPanelHud
        items={[{ ...expanded, minimized: true }]}
        onMinimize={() => undefined}
        onExpand={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('result-panel-orbit-chip');
    expect(html).toContain('Top chefs');
    expect(html).not.toContain('result-panel-dock');
    expect(html).not.toContain('result-panel-tabs');
    expect(html).not.toContain('data-focus="1"');
  });

  it('shows top tabs in focus mode and hides orbit chips', () => {
    const idle: SessionResultItem = {
      id: 'p2',
      minimized: true,
      panel: {
        kind: 'diagram',
        title: 'Checkout flow',
        source: 'flowchart TD\n  A-->B',
      },
    };
    const html = renderToStaticMarkup(
      <ResultPanelHud
        items={[expanded, idle]}
        onMinimize={() => undefined}
        onExpand={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('result-panel-tabs');
    expect(html).toContain('result-panel-tab');
    expect(html).toContain('Checkout flow');
    expect(html).toContain('result-panel-dock');
    expect(html).not.toContain('result-panel-orbit-chip');
    expect(html).toContain('data-active="1"');
    expect(html).toContain('Open Checkout flow');
    expect(html).toContain('Minimize Top chefs');
  });

  it('renders an HTML mockup iframe in the dock', () => {
    const html = renderToStaticMarkup(
      <ResultPanelHud
        items={[
          {
            id: 'm1',
            minimized: false,
            panel: {
              kind: 'mockup',
              title: 'Experiences Flow',
              html: '<div class="phone"><h1>Experiencias</h1></div>',
            },
          },
        ]}
        onMinimize={() => undefined}
        onExpand={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('result-panel-mockup-frame');
    expect(html).toContain('data-kind="mockup"');
    expect(html).toContain('Experiencias');
  });

  it('renders a diagram panel shell (mermaid loads client-side)', () => {
    const html = renderToStaticMarkup(
      <ResultPanelHud
        items={[
          {
            id: 'd1',
            minimized: false,
            panel: {
              kind: 'diagram',
              title: 'Checkout flow',
              source: 'flowchart TD\n  A-->B',
            },
          },
        ]}
        onMinimize={() => undefined}
        onExpand={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('Checkout flow');
    expect(html).toContain('data-kind="diagram"');
    expect(html).toContain('result-panel-diagram-loading');
  });

  it('renders markdown headings without raw hashes', () => {
    const html = renderToStaticMarkup(
      <ResultPanelHud
        items={[
          {
            id: 'md1',
            minimized: false,
            panel: {
              kind: 'markdown',
              title: 'Proposal',
              body: '# Experiences\n\n## Core idea\n\nHello.',
            },
          },
        ]}
        onMinimize={() => undefined}
        onExpand={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('result-md-h1');
    expect(html).toContain('Experiences');
    expect(html).not.toContain('# Experiences');
  });
});
