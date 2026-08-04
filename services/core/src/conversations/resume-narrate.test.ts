import { describe, expect, it } from 'vitest';
import { MockProvider, getProfile } from '@jarvis/model-gateway';
import {
  RESUME_NARRATION_RULES,
  fallbackResumeSpeech,
  formatTranscriptForResume,
  narrateResumeSpeech,
} from './resume-narrate.js';

describe('resume narration', () => {
  it('asks the model to take the reins, not a cold ready ping', () => {
    expect(RESUME_NARRATION_RULES).toMatch(/take the reins/i);
    expect(RESUME_NARRATION_RULES).toMatch(/where you left off/i);
    expect(RESUME_NARRATION_RULES).not.toMatch(/I've reloaded the chat/);
  });

  it('formats a compact THREAD for the model', () => {
    const formatted = formatTranscriptForResume({
      title: 'Chef funnel',
      messages: [
        { role: 'user', content: 'How do we grow chef supply?' },
        { role: 'assistant', content: 'Three levers: rescue, referral, earnings.' },
      ],
    });
    expect(formatted).toContain('TITLE: Chef funnel');
    expect(formatted).toContain('USER: How do we grow chef supply?');
    expect(formatted).toContain('JARVIS: Three levers');
  });

  it('fallback names the topic and invites a next step', () => {
    const spoken = fallbackResumeSpeech({
      title: 'Chef reliability',
      messages: [
        { role: 'user', content: 'Focus on no-shows first.' },
        { role: 'assistant', content: 'We should score chefs by reliability next.' },
      ],
    });
    expect(spoken).toMatch(/Chef reliability/);
    expect(spoken).toMatch(/left off|next/i);
  });

  it('returns model prose for the resume open', async () => {
    const provider = new MockProvider();
    provider.enqueue({
      events: [
        {
          type: 'text.delta',
          text:
            "Let's pick up the chef reliability plan. We left off scoring no-shows — " +
            'I can sketch a trust score next, or you can steer.',
        },
      ],
    });
    const spoken = await narrateResumeSpeech({
      provider,
      profile: getProfile('mock'),
      title: 'Chef reliability',
      messages: [
        { role: 'user', content: 'Focus on no-shows.' },
        { role: 'assistant', content: 'Reliability score next.' },
      ],
    });
    expect(spoken).toMatch(/chef reliability/i);
    expect(spoken).toMatch(/steer|sketch/i);
  });
});
