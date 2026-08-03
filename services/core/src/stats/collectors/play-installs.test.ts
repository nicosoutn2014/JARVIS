import { describe, expect, it } from 'vitest';
import { parsePlayInstallsFromHtml } from './play-installs.js';

describe('parsePlayInstallsFromHtml', () => {
  it('parses embedded 1K+ tuple', () => {
    const html = `xx["1,000+",1000,1561,"1K+"]yy`;
    expect(parsePlayInstallsFromHtml(html)).toEqual({ value: 1561, display: '1K+' });
  });

  it('parses visible Downloads label', () => {
    const html = `<div class="x">1K+</div><div class="g1rdde">Downloads</div>`;
    expect(parsePlayInstallsFromHtml(html)).toEqual({ value: 1000, display: '1K+' });
  });
});
