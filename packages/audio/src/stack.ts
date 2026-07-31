import { EnergyVadProvider, type EnergyVadOptions } from './energy-vad.js';
import { MockSpeechToTextProvider } from './mock-stt.js';
import { MockWakeWordProvider } from './mock-wake.js';
import type { SpeechToTextProvider, VadProvider, WakeWordProvider } from './providers.js';
import { SherpaOnnxWakeWordProvider } from './sherpa-wake.js';
import { WhisperCppSpeechToTextProvider } from './whisper-cpp.js';

export interface VoiceStackOptions {
  preferRealEngines?: boolean;
  vad?: EnergyVadOptions;
}

export interface VoiceStack {
  wake: WakeWordProvider;
  vad: VadProvider;
  stt: SpeechToTextProvider;
  /** True when wake is the injectable mock (models not ready). */
  usingMockWake: boolean;
  /** True when STT is the deterministic mock. */
  usingMockStt: boolean;
}

/**
 * Pick the best available providers. Real engines are preferred when healthy;
 * otherwise mocks keep the pipeline testable without model downloads.
 */
export async function createDefaultVoiceStack(
  options: VoiceStackOptions = {},
): Promise<VoiceStack> {
  const prefer = options.preferRealEngines !== false;
  const vad = new EnergyVadProvider(options.vad);
  const mockWake = new MockWakeWordProvider();
  const mockStt = new MockSpeechToTextProvider();

  let wake: WakeWordProvider = mockWake;
  let usingMockWake = true;
  if (prefer) {
    const sherpa = new SherpaOnnxWakeWordProvider();
    const h = await sherpa.health();
    if (h.ok) {
      wake = sherpa;
      usingMockWake = false;
    }
  }

  let stt: SpeechToTextProvider = mockStt;
  let usingMockStt = true;
  if (prefer) {
    const whisper = new WhisperCppSpeechToTextProvider();
    const h = await whisper.health();
    if (h.ok) {
      stt = whisper;
      usingMockStt = false;
    }
  }

  return { wake, vad, stt, usingMockWake, usingMockStt };
}
