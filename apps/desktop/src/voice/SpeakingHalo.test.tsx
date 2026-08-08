import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SpeakingHalo } from './SpeakingHalo.js';

describe('SpeakingHalo', () => {
  it('renders nothing when inactive', () => {
    const html = renderToStaticMarkup(<SpeakingHalo active={false} />);
    expect(html).toBe('');
  });

  it('renders a canvas when active', () => {
    const html = renderToStaticMarkup(
      <SpeakingHalo
        active
        getLevel={() => 0.5}
        getSpectrum={(out) => {
          out.fill(0.4);
          return out.length;
        }}
      />,
    );
    expect(html).toContain('speaking-halo');
    expect(html).toContain('<canvas');
  });
});
