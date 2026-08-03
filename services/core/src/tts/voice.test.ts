import { describe, expect, it } from 'vitest';
import { KOKORO_VOICE_EN, KOKORO_VOICE_ES, resolveKokoroSpeakVoice } from './voice.js';

describe('resolveKokoroSpeakVoice', () => {
  it('uses em_alex for Spanish utterances on kokoro', () => {
    expect(
      resolveKokoroSpeakVoice({
        text: 'Dale — lo paso a Coding y te aviso cuando esté listo.',
        provider: 'kokoro',
        configuredVoice: KOKORO_VOICE_EN,
      }),
    ).toBe(KOKORO_VOICE_ES);
  });

  it('keeps the English blend for English utterances', () => {
    expect(
      resolveKokoroSpeakVoice({
        text: "Coding is on it — I'll ping you when it's done.",
        provider: 'kokoro',
        configuredVoice: KOKORO_VOICE_EN,
      }),
    ).toBe(KOKORO_VOICE_EN);
  });

  it('honors an explicit per-request override', () => {
    expect(
      resolveKokoroSpeakVoice({
        text: 'Dale, listo.',
        provider: 'kokoro',
        configuredVoice: KOKORO_VOICE_EN,
        overrideVoice: 'bm_lewis',
      }),
    ).toBe('bm_lewis');
  });

  it('does not switch voice for non-kokoro providers', () => {
    expect(
      resolveKokoroSpeakVoice({
        text: 'Dale, te aviso cuando termine.',
        provider: 'system',
        configuredVoice: 'Samantha',
      }),
    ).toBe('Samantha');
  });
});
