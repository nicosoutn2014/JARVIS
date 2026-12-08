import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { App } from './App.js';

describe('App', () => {
  it('renders chat UI with project controls and Jarvis visual', () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain('J.A.R.V.I.S');
    expect(html).toContain('jarvis-visual');
    expect(html).toContain('Select project');
    expect(html).toContain('Activity');
    expect(html).toContain('Run task');
    expect(html).toContain('Ask Jarvis');
    expect(html).toContain('Attach screenshot, PDF, or spreadsheet');
    expect(html).toContain('Widen chat');
    expect(html).toContain('Widen chat beside Jarvis');
    expect(html).not.toContain('chat-focus-scrim');
    expect(html).toContain('Resize chat panel');
    expect(html).toContain('Fase 12');
    expect(html).toContain('Devices (LAN)');
    expect(html).toContain('Voice');
    expect(html).toContain('Mic off');
    expect(html).toContain('Voice on');
    expect(html).toContain('agent-roster');
    expect(html).toContain('Developer');
    expect(html).toContain('Spec');
    expect(html).toContain('Speech (Kokoro)');
    expect(html).toContain('Test speak');
    expect(html).toContain('Memory');
  });
});
