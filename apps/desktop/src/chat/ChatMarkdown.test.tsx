import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatMarkdown } from './ChatMarkdown.js';

describe('ChatMarkdown', () => {
  it('renders bold, inline code, and lists', () => {
    const html = renderToStaticMarkup(
      <ChatMarkdown
        content={
          'The service is a **NestJS** API.\n\n- Runtime: `nestjs`\n- DB: MongoDB'
        }
      />,
    );
    expect(html).toContain('<strong>NestJS</strong>');
    expect(html).toContain('<code class="md-code">nestjs</code>');
    expect(html).toContain('<ul class="md-list">');
    expect(html).not.toContain('**NestJS**');
    expect(html).not.toContain('`nestjs`');
  });

  it('treats unicode bullets as list items without a blank line', () => {
    const html = renderToStaticMarkup(
      <ChatMarkdown content={'**Stack**\n• Runtime: Node\n• DB: Mongo'} />,
    );
    expect(html).toContain('<strong>Stack</strong>');
    expect(html).toContain('<ul class="md-list">');
    expect(html).toContain('Runtime: Node');
    expect(html).not.toContain('•');
  });
});
