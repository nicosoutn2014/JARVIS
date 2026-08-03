import { describe, expect, it } from 'vitest';
import { MAIL_PREVIEW_MAX, previewSnippet } from './mail-inbox.js';

describe('mail_inbox preview helpers', () => {
  it('caps HUD cards at 4', () => {
    expect(MAIL_PREVIEW_MAX).toBe(4);
  });

  it('builds a short single-line-ish snippet', () => {
    const long = `${'palabra '.repeat(120)}fin`;
    const { snippet, truncated } = previewSnippet(long);
    expect(truncated).toBe(true);
    expect(snippet.length).toBeLessThanOrEqual(500);
    expect(snippet).toContain('palabra');
  });

  it('keeps short bodies intact', () => {
    const { snippet, truncated } = previewSnippet('Hola, ¿llegó mi pedido?');
    expect(truncated).toBe(false);
    expect(snippet).toBe('Hola, ¿llegó mi pedido?');
  });

  it('strips HTML and MIME noise from snippets', () => {
    const { snippet } = previewSnippet(
      'charset="UTF-8" <div dir="auto">Hola, le?</div><div dir="auto"><br>--0000000000fcfd240657de7f70',
    );
    expect(snippet).not.toContain('<div');
    expect(snippet).not.toContain('charset');
    expect(snippet).not.toContain('0000000000');
    expect(snippet).toContain('Hola, le?');
  });
});
