import { describe, expect, it, vi } from 'vitest';
import { EnergyVadProvider } from './energy-vad.js';
import { MockSpeechToTextProvider } from './mock-stt.js';
import { MockWakeWordProvider } from './mock-wake.js';
import { isSleepCommand, isNonSpeechTranscript, VoicePipeline } from './pipeline.js';
import { encodeWavPcm16 } from './whisper-cpp.js';

function silence(n: number): Int16Array {
  return new Int16Array(n);
}

function tone(n: number, amp = 4000): Int16Array {
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.sin(i / 8) * amp;
  return out;
}

describe('EnergyVadProvider', () => {
  it('opens and closes an utterance from energy', () => {
    const vad = new EnergyVadProvider({
      speechThreshold: 500,
      startFrames: 2,
      endFrames: 3,
    });
    expect(vad.pushPcm({ samples: silence(320), sampleRate: 16_000, capturedAtMs: 0 }).type).toBe(
      'silence',
    );
    expect(vad.pushPcm({ samples: tone(320), sampleRate: 16_000, capturedAtMs: 20 }).type).toBe(
      'silence',
    );
    expect(vad.pushPcm({ samples: tone(320), sampleRate: 16_000, capturedAtMs: 40 }).type).toBe(
      'speech_start',
    );
    expect(vad.pushPcm({ samples: tone(320), sampleRate: 16_000, capturedAtMs: 60 }).type).toBe(
      'speech_continue',
    );
    expect(vad.pushPcm({ samples: silence(320), sampleRate: 16_000, capturedAtMs: 80 }).type).toBe(
      'speech_continue',
    );
    expect(vad.pushPcm({ samples: silence(320), sampleRate: 16_000, capturedAtMs: 100 }).type).toBe(
      'speech_continue',
    );
    const end = vad.pushPcm({ samples: silence(320), sampleRate: 16_000, capturedAtMs: 120 });
    expect(end.type).toBe('speech_end');
    if (end.type === 'speech_end') expect(end.pcm.length).toBeGreaterThan(0);
  });

  it('waits endSilenceMs before closing (mid-sentence pause)', () => {
    // 1600 samples @ 16kHz = 100ms per frame → need ~5 silence frames for 500ms
    const frame = 1600;
    const vad = new EnergyVadProvider({
      speechThreshold: 100,
      startFrames: 1,
      endSilenceMs: 500,
    });
    expect(vad.pushPcm({ samples: tone(frame), sampleRate: 16_000, capturedAtMs: 0 }).type).toBe(
      'speech_start',
    );
    expect(vad.pushPcm({ samples: silence(frame), sampleRate: 16_000, capturedAtMs: 100 }).type).toBe(
      'speech_continue',
    );
    expect(vad.pushPcm({ samples: silence(frame), sampleRate: 16_000, capturedAtMs: 200 }).type).toBe(
      'speech_continue',
    );
    expect(vad.pushPcm({ samples: silence(frame), sampleRate: 16_000, capturedAtMs: 300 }).type).toBe(
      'speech_continue',
    );
    expect(vad.pushPcm({ samples: silence(frame), sampleRate: 16_000, capturedAtMs: 400 }).type).toBe(
      'speech_continue',
    );
    const end = vad.pushPcm({
      samples: silence(frame),
      sampleRate: 16_000,
      capturedAtMs: 500,
    });
    expect(end.type).toBe('speech_end');
  });
});

describe('isSleepCommand', () => {
  it('matches english and spanish sleep phrases', () => {
    expect(isSleepCommand('Go to sleep')).toBe(true);
    expect(isSleepCommand('duerme por favor')).toBe(true);
    expect(isSleepCommand('please sleep now')).toBe(true);
    expect(isSleepCommand('what is this project')).toBe(false);
    // Short token must be a whole word — echo of "asleep" / "sleeping" must not sleep.
    expect(isSleepCommand('falling asleep')).toBe(false);
    expect(isSleepCommand('still sleeping')).toBe(false);
  });
});

describe('isNonSpeechTranscript', () => {
  it('filters whisper noise labels', () => {
    expect(isNonSpeechTranscript('(keyboard clicking)')).toBe(true);
    expect(isNonSpeechTranscript('[BLANK_AUDIO]')).toBe(true);
    expect(isNonSpeechTranscript('(silence)')).toBe(true);
    expect(isNonSpeechTranscript('What is this project?')).toBe(false);
  });
});

describe('encodeWavPcm16', () => {
  it('writes a valid RIFF header', () => {
    const wav = encodeWavPcm16(tone(16), 16_000);
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.length).toBe(44 + 32);
  });
});

describe('VoicePipeline', () => {
  it('wakes, transcribes, and enters follow-up without running STT while sleeping', async () => {
    const wake = new MockWakeWordProvider();
    const vad = new EnergyVadProvider({ startFrames: 1, endFrames: 1, speechThreshold: 100 });
    const stt = new MockSpeechToTextProvider({ text: 'What is this project?', language: 'en' });
    const states: string[] = [];
    const think = vi.fn(() => Promise.resolve({ thinkMs: 1, speakMs: 1 }));

    const pipeline = new VoicePipeline({
      wake,
      vad,
      stt,
      followUpMs: 50,
      onState: (s) => states.push(s),
      onThinkAndSpeak: think,
    });

    await pipeline.start();
    expect(pipeline.getStatus().state).toBe('sleeping');

    // Sleeping: tone alone must not invoke STT.
    const spy = vi.spyOn(stt, 'transcribe');
    pipeline.pushPcm({ samples: tone(640), sampleRate: 16_000, capturedAtMs: 0 });
    expect(spy).not.toHaveBeenCalled();

    pipeline.injectWake('hey jarvis');
    await vi.waitFor(() => expect(pipeline.getStatus().state).toBe('listening'));

    pipeline.pushPcm({ samples: tone(640), sampleRate: 16_000, capturedAtMs: 10 });
    pipeline.pushPcm({ samples: silence(640), sampleRate: 16_000, capturedAtMs: 50 });

    await vi.waitFor(() => expect(think).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledTimes(1);
    expect(states).toContain('awakening');
    expect(states).toContain('transcribing');
    expect(states).toContain('thinking');
    expect(states).toContain('follow_up_window');

    await pipeline.stop();
  });

  it('leaves listening for follow-up when no speech after wake', async () => {
    vi.useFakeTimers();
    const wake = new MockWakeWordProvider();
    const vad = new EnergyVadProvider({ startFrames: 1, endFrames: 1, speechThreshold: 100 });
    const stt = new MockSpeechToTextProvider({ text: 'hi', language: 'en' });
    const pipeline = new VoicePipeline({
      wake,
      vad,
      stt,
      followUpMs: 5_000,
      listenNoSpeechMs: 200,
    });
    await pipeline.start();
    pipeline.injectWake();
    expect(pipeline.getStatus().state).toBe('listening');
    // Silence only — VAD never opens, so speech_end never fires.
    pipeline.pushPcm({ samples: silence(640), sampleRate: 16_000, capturedAtMs: 1 });
    await vi.advanceTimersByTimeAsync(200);
    expect(pipeline.getStatus().state).toBe('follow_up_window');
    await pipeline.stop();
    vi.useRealTimers();
  });

  it('returns to sleeping on sleep command', async () => {
    const wake = new MockWakeWordProvider();
    const vad = new EnergyVadProvider({ startFrames: 1, endFrames: 1, speechThreshold: 100 });
    const stt = new MockSpeechToTextProvider({ text: 'go to sleep', language: 'en' });
    const pipeline = new VoicePipeline({ wake, vad, stt, followUpMs: 5_000 });
    await pipeline.start();
    pipeline.injectWake();
    await vi.waitFor(() => expect(pipeline.getStatus().state).toBe('listening'));
    pipeline.pushPcm({ samples: tone(640), sampleRate: 16_000, capturedAtMs: 1 });
    pipeline.pushPcm({ samples: silence(640), sampleRate: 16_000, capturedAtMs: 2 });
    await vi.waitFor(() => expect(pipeline.getStatus().state).toBe('sleeping'));
    await pipeline.stop();
  });

  it('ignores VAD speech_start during post-TTS echo guard', async () => {
    const wake = new MockWakeWordProvider();
    const vad = new EnergyVadProvider({ startFrames: 1, endFrames: 1, speechThreshold: 100 });
    const stt = new MockSpeechToTextProvider({ text: 'hi', language: 'en' });
    const pipeline = new VoicePipeline({ wake, vad, stt, followUpMs: 5_000 });
    await pipeline.start();
    pipeline.markSpeaking(true);
    expect(pipeline.getStatus().state).toBe('speaking');
    pipeline.markSpeaking(false);
    expect(pipeline.getStatus().state).toBe('follow_up_window');
    // Loud frame would normally open listening — echo guard must keep follow-up.
    pipeline.pushPcm({ samples: tone(640), sampleRate: 16_000, capturedAtMs: 1 });
    expect(pipeline.getStatus().state).toBe('follow_up_window');
    await pipeline.stop();
  });

  it('beginThinking holds the turn so handleWake does not force listening', async () => {
    const wake = new MockWakeWordProvider();
    const vad = new EnergyVadProvider({ startFrames: 1, endFrames: 1, speechThreshold: 100 });
    const stt = new MockSpeechToTextProvider({ text: 'hi', language: 'en' });
    const pipeline = new VoicePipeline({
      wake,
      vad,
      stt,
      onWake: () => {
        pipeline.beginThinking('soft_brief');
      },
    });
    await pipeline.start();
    pipeline.injectWake('hey jarvis');
    expect(pipeline.getStatus().state).toBe('thinking');
    await pipeline.stop();
  });

  it('ignores mic energy while speaking (no barge-in)', async () => {
    const wake = new MockWakeWordProvider();
    const vad = new EnergyVadProvider({ startFrames: 1, endFrames: 1, speechThreshold: 100 });
    const stt = new MockSpeechToTextProvider({ text: 'wait', language: 'en' });
    const pipeline = new VoicePipeline({ wake, vad, stt });
    await pipeline.start();
    pipeline.markSpeaking(true);
    pipeline.pushPcm({ samples: tone(640), sampleRate: 16_000, capturedAtMs: 1 });
    pipeline.pushPcm({ samples: tone(640), sampleRate: 16_000, capturedAtMs: 2 });
    expect(pipeline.getStatus().state).toBe('speaking');
    await pipeline.stop();
  });
});
