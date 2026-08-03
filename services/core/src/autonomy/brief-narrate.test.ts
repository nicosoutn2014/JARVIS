import { describe, expect, it } from 'vitest';
import { MockProvider } from '@jarvis/model-gateway';
import { getProfile } from '@jarvis/model-gateway';
import { narrateOpsBriefSpeech, SOFT_WAKE_NARRATION_RULES } from './brief-narrate.js';

describe('narrateOpsBriefSpeech', () => {
  it('ships intent rules without stock catchphrases', () => {
    expect(SOFT_WAKE_NARRATION_RULES).toMatch(/vary the opening/i);
    expect(SOFT_WAKE_NARRATION_RULES).toMatch(/do not invent/i);
    expect(SOFT_WAKE_NARRATION_RULES).not.toMatch(/Good morning, sir, let me give you/);
  });

  it('returns model prose from facts', async () => {
    const provider = new MockProvider();
    provider.enqueue({
      events: [
        {
          type: 'text.delta',
          text: 'Morning — quick business update. Twelve bookings today, and one P0 on Sentry: REACT-NATIVE-2R.',
        },
      ],
    });
    const spoken = await narrateOpsBriefSpeech({
      provider,
      profile: getProfile('mock'),
      boardLines: ['12 bookings today.'],
      autonomySpoken: 'One P0 on Sentry: REACT-NATIVE-2R.',
      offerMailPreview: false,
    });
    expect(spoken).toMatch(/Morning/);
    expect(spoken).toContain('REACT-NATIVE-2R');
  });
});
