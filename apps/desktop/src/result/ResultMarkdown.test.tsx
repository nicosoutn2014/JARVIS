import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ResultMarkdown } from './ResultMarkdown.js';

describe('ResultMarkdown', () => {
  it('renders headings, fences, and lists', () => {
    const html = renderToStaticMarkup(
      <ResultMarkdown
        content={[
          '# Title',
          '',
          '## Core idea',
          '',
          '- one',
          '- two',
          '',
          '```js',
          'const x = 1;',
          '```',
        ].join('\n')}
      />,
    );
    expect(html).toContain('result-md-h1');
    expect(html).toContain('Title');
    expect(html).toContain('result-md-h2');
    expect(html).toContain('Core idea');
    expect(html).toContain('result-md-pre');
    expect(html).toContain('const x = 1;');
    expect(html).not.toContain('# Title');
    expect(html).not.toContain('```js');
  });
});
