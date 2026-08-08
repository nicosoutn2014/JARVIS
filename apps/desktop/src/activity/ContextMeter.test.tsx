import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ContextMeter, formatCount, pressureLevel } from './ContextMeter.js';

describe('pressureLevel', () => {
  it('stays calm well below the budget', () => {
    expect(pressureLevel(12_000, 48_000)).toBe('calm');
  });

  it('warns on the approach to the fold', () => {
    expect(pressureLevel(35_000, 48_000)).toBe('warn');
  });

  it('flags a budget about to fold', () => {
    expect(pressureLevel(45_000, 48_000)).toBe('high');
  });

  it('treats a missing budget as calm rather than dividing by zero', () => {
    expect(pressureLevel(1000, 0)).toBe('calm');
  });
});

describe('formatCount', () => {
  it('keeps small counts exact', () => {
    expect(formatCount(842)).toBe('842');
  });

  it('abbreviates thousands', () => {
    expect(formatCount(6100)).toBe('6.1k');
  });
});

describe('ContextMeter', () => {
  it('renders the ratio and a progressbar with the fill percentage', () => {
    const html = renderToStaticMarkup(<ContextMeter contextChars={24_000} budget={48_000} />);
    expect(html).toContain('24.0k / 48.0k ctx');
    expect(html).toContain('aria-valuenow="50"');
    expect(html).toContain('width:50%');
    expect(html).toContain('data-level="calm"');
  });

  it('caps the bar when the transcript overflows the budget', () => {
    const html = renderToStaticMarkup(<ContextMeter contextChars={60_000} budget={48_000} />);
    expect(html).toContain('aria-valuenow="100"');
    expect(html).toContain('data-level="high"');
  });

  it("carries the provider's prompt tokens in the tooltip when reported", () => {
    const html = renderToStaticMarkup(
      <ContextMeter contextChars={24_000} budget={48_000} promptTokens={6100} />,
    );
    expect(html).toContain('6.1k prompt tokens');
  });

  it('omits the token figure when the provider reports none', () => {
    const html = renderToStaticMarkup(<ContextMeter contextChars={24_000} budget={48_000} />);
    expect(html).not.toContain('prompt tokens');
  });

  it('renders nothing without a budget', () => {
    expect(renderToStaticMarkup(<ContextMeter contextChars={100} budget={0} />)).toBe('');
  });
});
