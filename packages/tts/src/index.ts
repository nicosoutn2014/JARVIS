export type { TTSProvider, SpeakOptions, AudioChunk } from './provider.js';
export { redactForSpeech } from './redact.js';
export type { RedactionResult } from './redact.js';
export { assertLoopbackBaseUrl } from './loopback.js';
export { DEFAULT_TTS_PROFILES, getTtsProfile } from './profiles.js';
export { KokoroProvider } from './kokoro.js';
export type { KokoroProviderOptions } from './kokoro.js';
export { FishAudioProvider } from './fish.js';
export type { FishAudioProviderOptions } from './fish.js';
export { createTtsProvider, resolveTtsProviderId } from './factory.js';
export type { CreateTtsProviderOptions } from './factory.js';
export { MockTtsProvider } from './mock.js';
export { SystemTtsProvider } from './system.js';
export { speakRedacted, speakRedactedBySentence } from './speak.js';
export type { SpeakResult, SentenceSpeakEvent } from './speak.js';
export {
  splitSentences,
  splitOversizedSentence,
  spokenLead,
  sanitizeForSpeech,
  textForSpeech,
  MAX_TTS_CHUNK_CHARS,
} from './sentences.js';
export type { TextForSpeechLimits } from './sentences.js';
