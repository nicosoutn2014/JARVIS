import type { JarvisEvent, VoiceStatus, VoiceUtterance } from '@jarvis/contracts';
import { VoiceStatusSchema } from '@jarvis/contracts';
import {
  createDefaultVoiceStack,
  languageInstruction,
  VoicePipeline,
  type VoiceStack,
} from '@jarvis/audio';
import type { PermissionEngine } from '@jarvis/permissions';
import { runChat } from '../chat/orchestrator.js';
import type { ModelRuntime } from '../chat/runtime.js';
import type { CoreStore } from '../store.js';
import type { TtsRuntime } from '../tts/runtime.js';

export type VoiceEventListener = (event: JarvisEvent) => void;

export interface VoiceRuntime {
  getStatus(): Promise<VoiceStatus>;
  start(): Promise<VoiceStatus>;
  stop(): Promise<VoiceStatus>;
  sleep(): Promise<VoiceStatus>;
  injectWake(keyword?: string): void;
  pushPcm(samples: Int16Array, sampleRate: number, capturedAtMs: number): void;
  onDeviceChanged(): void;
  setMicStreaming(streaming: boolean): void;
  subscribe(listener: VoiceEventListener): () => void;
  shutdown(): Promise<void>;
}

export interface CreateVoiceRuntimeOptions {
  store: CoreStore;
  model: ModelRuntime;
  permissions: PermissionEngine;
  tts: TtsRuntime;
  /** Force mock STT/wake even when real engines are configured. */
  forceMock?: boolean;
}

export async function createVoiceRuntime(
  options: CreateVoiceRuntimeOptions,
): Promise<VoiceRuntime> {
  const stack: VoiceStack = await createDefaultVoiceStack({
    preferRealEngines: options.forceMock !== true,
  });

  const listeners = new Set<VoiceEventListener>();
  const emit = (event: JarvisEvent): void => {
    for (const l of listeners) l(event);
  };

  const unsubTts = options.tts.subscribe((event) => emit(event));

  const box: { pipeline?: VoicePipeline } = {};
  box.pipeline = new VoicePipeline({
    wake: stack.wake,
    vad: stack.vad,
    stt: stack.stt,
    onState: (state, detail) => {
      emit({
        type: 'voice.state',
        state,
        ...(detail !== undefined ? { detail } : {}),
      });
    },
    onWake: (ev) => {
      emit({
        type: 'voice.wake',
        keyword: ev.keyword,
        confidence: ev.confidence,
        latencyMs: ev.latencyMs,
      });
    },
    onUtterance: (utterance) => {
      emit({ type: 'voice.transcript', utterance });
      emit({ type: 'voice.timing', timings: utterance.timings });
    },
    onError: (code, message) => {
      emit({ type: 'voice.error', code, message });
    },
    onThinkAndSpeak: async (utterance) => {
      return thinkAndSpeak({
        utterance,
        store: options.store,
        model: options.model,
        permissions: options.permissions,
        tts: options.tts,
        pipeline: box.pipeline!,
        emit,
      });
    },
  });
  const pipeline = box.pipeline;

  const buildStatus = async (): Promise<VoiceStatus> => {
    const base = pipeline.getStatus();
    const profile = await options.tts.profile();
    const [wake, vad, stt, ttsHealth] = await Promise.all([
      stack.wake.health(),
      stack.vad.health(),
      stack.stt.health(),
      options.tts.health(),
    ]);
    return VoiceStatusSchema.parse({
      ...base,
      wake,
      vad,
      stt,
      tts: {
        ok: ttsHealth.ok,
        provider: ttsHealth.provider,
        detail: ttsHealth.error ?? `voice=${profile.voice}`,
        ...(ttsHealth.latencyMs !== undefined ? { latencyMs: ttsHealth.latencyMs } : {}),
      },
      sampleRate: 16_000,
      persistRawAudio: false,
    });
  };

  return {
    async getStatus() {
      return buildStatus();
    },
    async start() {
      await pipeline.start();
      options.store.appendAudit({
        ...(options.store.session ? { sessionId: options.store.session.id } : {}),
        actor: 'user',
        category: 'session',
        summary: 'Voice pipeline started',
        data: {
          wake: stack.wake.id,
          vad: stack.vad.id,
          stt: stack.stt.id,
          tts: await options.tts.providerId(),
          usingMockWake: stack.usingMockWake,
          usingMockStt: stack.usingMockStt,
        },
      });
      return buildStatus();
    },
    async stop() {
      options.tts.stop();
      await pipeline.stop();
      return buildStatus();
    },
    async sleep() {
      options.tts.stop();
      pipeline.sleepNow('manual_sleep');
      return buildStatus();
    },
    injectWake(keyword) {
      pipeline.injectWake(keyword);
    },
    pushPcm(samples, sampleRate, capturedAtMs) {
      pipeline.pushPcm({ samples, sampleRate, capturedAtMs });
    },
    onDeviceChanged() {
      pipeline.onDeviceChanged();
    },
    setMicStreaming(streaming) {
      pipeline.setMicStreaming(streaming);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async shutdown() {
      options.tts.stop();
      unsubTts();
      await pipeline.stop();
      listeners.clear();
    },
  };
}

async function thinkAndSpeak(args: {
  utterance: VoiceUtterance;
  store: CoreStore;
  model: ModelRuntime;
  permissions: PermissionEngine;
  tts: TtsRuntime;
  pipeline: VoicePipeline;
  emit: VoiceEventListener;
}): Promise<{ thinkMs?: number; speakMs?: number }> {
  const { utterance, store, model, permissions, tts, pipeline, emit } = args;
  const project = store.project;
  const session = store.session;
  if (!project || !session) {
    emit({
      type: 'voice.error',
      code: 'no_project',
      message: 'Select a project before talking to Jarvis',
    });
    return {};
  }

  const thinkStart = Date.now();
  const langHint = languageInstruction(utterance.language);
  const userMessage =
    langHint === ''
      ? utterance.text
      : `${utterance.text}\n\n(${langHint} Keep the spoken lead sentence short; put detail in the written answer.)`;

  const signal = new AbortController().signal;
  let answer = '';
  for await (const ev of runChat({
    project,
    sessionId: session.id,
    store,
    provider: model.provider,
    profile: model.profile,
    userMessage,
    history: store.chatHistory(),
    signal,
    permissions,
  })) {
    if (ev.type === 'text.delta') answer += ev.text;
    if (
      ev.type === 'tool.called' ||
      ev.type === 'tool.completed' ||
      ev.type === 'audit.logged' ||
      ev.type === 'permission.requested' ||
      ev.type === 'permission.resolved' ||
      ev.type === 'permission.receipt' ||
      ev.type === 'brain.node.read' ||
      ev.type === 'brain.indexed' ||
      ev.type === 'brain.invalidated'
    ) {
      emit(ev);
    }
  }
  const thinkMs = Date.now() - thinkStart;
  if (answer.trim() !== '') {
    store.appendChatTurn(userMessage, answer);
  }
  if (answer.trim() === '') return { thinkMs };

  const speakStart = Date.now();
  pipeline.markSpeaking(true);
  try {
    for await (const ev of tts.speak(
      { text: answer },
      { signal: new AbortController().signal, leadOnly: true },
    )) {
      // Events already fan out via tts.subscribe → voice emit.
      void ev;
    }
  } finally {
    pipeline.markSpeaking(false);
  }
  return { thinkMs, speakMs: Date.now() - speakStart };
}
