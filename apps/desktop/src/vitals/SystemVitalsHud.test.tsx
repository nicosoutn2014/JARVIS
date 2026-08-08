import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatPct, vitalsLevel, VitalsDonut } from './SystemVitalsHud.js';

describe('SystemVitalsHud helpers', () => {
  it('maps pressure bands', () => {
    expect(vitalsLevel(10)).toBe('calm');
    expect(vitalsLevel(70)).toBe('warn');
    expect(vitalsLevel(95)).toBe('high');
  });

  it('formats percent', () => {
    expect(formatPct(12.4)).toBe('12%');
    expect(formatPct(100)).toBe('100%');
  });
});

describe('VitalsDonut', () => {
  it('renders label, value, and level', () => {
    const html = renderToStaticMarkup(<VitalsDonut label="CPU" value={82} />);
    expect(html).toContain('vitals-donut');
    expect(html).toContain('data-level="warn"');
    expect(html).toContain('CPU');
    expect(html).toContain('82%');
  });
});
