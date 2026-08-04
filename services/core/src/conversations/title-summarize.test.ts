import { describe, expect, it } from 'vitest';
import { MockProvider, getProfile } from '@jarvis/model-gateway';
import {
  TITLE_SUMMARIZE_RULES,
  heuristicConversationTitle,
  summarizeConversationTitle,
} from './title-summarize.js';

describe('conversation title summarize', () => {
  it('asks for a short Recents-style title', () => {
    expect(TITLE_SUMMARIZE_RULES).toMatch(/3–6 words/i);
    expect(TITLE_SUMMARIZE_RULES).toMatch(/ChatGPT Recents/i);
  });

  it('heuristic strips lead-ins and keeps a short topic', () => {
    expect(
      heuristicConversationTitle([
        {
          role: 'user',
          content:
            'Can you look up booking 6a71fa6cf221cb43842ae8a2 and tell me why it is stuck in pending?',
        },
      ]),
    ).toMatch(/^look up booking/i);

    expect(
      heuristicConversationTitle([
        { role: 'user', content: 'Podrías ayudarme a mejorar la base de chefs y hacerla más confiable?' },
      ]),
    ).toMatch(/mejorar la base de chefs/i);
  });

  it('uses the model title when available', async () => {
    const provider = new MockProvider();
    provider.enqueue({
      events: [{ type: 'text.delta', text: 'Chef reliability strategy' }],
    });
    const title = await summarizeConversationTitle({
      provider,
      profile: getProfile('mock'),
      messages: [
        { role: 'user', content: 'How do we grow a more reliable chef base?' },
        { role: 'assistant', content: 'Three levers…' },
      ],
    });
    expect(title).toBe('Chef reliability strategy');
  });
});
