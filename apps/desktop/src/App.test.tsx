import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { App } from './App.js';

describe('App', () => {
  it('renders the shell with the Jarvis visual on the right', () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain('J.A.R.V.I.S');
    expect(html).toContain('jarvis-visual');
    expect(html).toContain('Core status unknown');
  });
});
