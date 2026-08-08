import { describe, expect, it } from 'vitest';
import { prepareMockupHtml } from './HtmlMockup.js';

describe('prepareMockupHtml', () => {
  it('wraps fragments in a document', () => {
    const out = prepareMockupHtml('<div class="phone">Hi</div>');
    expect(out).toContain('<!DOCTYPE html>');
    expect(out).toContain('<div class="phone">Hi</div>');
  });

  it('strips remote scripts but keeps inline', () => {
    const out = prepareMockupHtml(
      '<html><body><script src="https://evil.example/x.js"></script><script>window.ok=1</script></body></html>',
    );
    expect(out).not.toContain('evil.example');
    expect(out).toContain('window.ok=1');
  });
});
