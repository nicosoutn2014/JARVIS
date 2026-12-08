import type { JarvisEvent, VoiceStatus, VoiceUtterance } from '@jarvis/contracts';
import { VoiceStatusSchema } from '@jarvis/contracts';
import {
  createDefaultVoiceStack,
  languageInstruction,
  VoicePipeline,
  type VoiceStack,
} from '@jarvis/audio';
import type { PermissionEngine } from '@jarvis/permissions';
import { narrateOpsBriefSpeech } from '../autonomy/brief-narrate.js';
import { runOpsBriefRitual } from '../autonomy/ops-brief-ritual.js';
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
  /** Desktop finished playing the last TTS PCM queue. */
  notifyPlaybackDone(): void;
  /** Barge-in / client cancel: stop synth + playback wait, listen. */
  cancelTts(): void;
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
  const endSilenceRaw = process.env.JARVIS_VAD_END_SILENCE_MS?.trim();
  const endSilenceMs = endSilenceRaw ? Number(endSilenceRaw) : undefined;
  const vadOptions =
    endSilenceMs !== undefined && Number.isFinite(endSilenceMs) && endSilenceMs > 0
      ? { endSilenceMs }
      : undefined;
  const stack: VoiceStack = await createDefaultVoiceStack({
    preferRealEngines: options.forceMock !== true,
    ...(vadOptions ? { vad: vadOptions } : {}),
  });

  const listeners = new Set<VoiceEventListener>();
  const emit = (event: JarvisEvent): void => {
    for (const l of listeners) l(event);
  };

  /** Resolves when the desktop reports the TTS PCM queue has drained. */
  let playbackResolve: (() => void) | undefined;

  const notifyPlaybackDone = (): void => {
    const resolve = playbackResolve;
    playbackResolve = undefined;
    resolve?.();
    // Unblock the TTS queue so the next enqueued utterance can start.
    options.tts.notifyPlaybackDone();
  };

  const waitForPlaybackDone = (fallbackMs: number): Promise<void> =>
    new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        playbackResolve = undefined;
        clearTimeout(timer);
        resolve();
      };
      playbackResolve = finish;
      const timer = setTimeout(finish, Math.max(400, fallbackMs));
    });

  const unsubTts = options.tts.subscribe((event) => emit(event));
  // Job completion / side-channel events (async delegate) → same WS as voice.
  const unsubStore = options.store.subscribeEvents((event) => emit(event));

  const box: { pipeline?: VoicePipeline } = {};
  box.pipeline = new VoicePipeline({
    wake: stack.wake,
    vad: stack.vad,
    stt: stack.stt,
    followUpMs: 45_000,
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
      // Wake only → listening. Do not auto-run ops_brief; user asks for stats.
    },
    onUtterance: (utterance) => {
      if (utterance.language === 'es' || utterance.language === 'en') {
        options.store.setLastVoiceLanguage(utterance.language);
      }
      // Persist before the desktop sees the event / flips to thinking, so a
      // refreshHistory on thinking already includes the user line.
      options.store.appendUserMessage(utterance.text);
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
        waitForPlaybackDone,
      });
    },
  });
  const pipeline = box.pipeline;

  const cancelTts = (): void => {
    options.tts.stop();
    notifyPlaybackDone();
    emit({ type: 'tts.cancel' });
    if (pipeline.getStatus().state === 'speaking') {
      pipeline.markSpeaking(false);
    }
  };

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
    notifyPlaybackDone,
    cancelTts,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async shutdown() {
      options.tts.stop();
      unsubTts();
      unsubStore();
      notifyPlaybackDone();
      await pipeline.stop();
      listeners.clear();
    },
  };
}

/**
 * Short, honest cues while the model works — only when the turn is actually
 * taking time or using tools. Immediate ACK on every utterance made short
 * courtesy replies ("thanks", "you up?") feel robotic.
 */
/** Jarvis always speaks English cues, regardless of STT language. */
const ACK_LINES = ['On it.', 'Let me look that up.', 'One moment, checking.', 'Okay, let me see.'] as const;
const PROGRESS_LINES = [
  'Still on it, one moment.',
  'Almost there, still checking.',
  'Give me a second more.',
] as const;
/** Wait this long before an ACK on a quiet think — short replies stay silent.
 * Local models often need ~2s even for "thanks" / "anytime"; 1.5s still fired. */
const DEFERRED_ACK_MS = 3_000;
const PROGRESS_CUE_MS = 14_000;
const MAX_PROGRESS_CUES = 3;

function pick(lines: readonly string[]): string {
  return lines[Math.floor(Math.random() * lines.length)]!;
}

/** Board / morning-brief style asks — used when the model returns empty prose. */
export function looksLikeBusinessBriefAsk(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (t.length < 4 || t.length > 160) return false;
  return (
    /\b(brief|board|negocio|business|ops|stats|números|numeros|kpi|sentry|inbox|app)\b/i.test(t) ||
    /c[oó]mo\s+(va|est[aá]|anda)/i.test(t) ||
    /how('?s| is)\s+(the\s+)?(business|board|ops|app)/i.test(t) ||
    /how('?s| is)\s+it\s+going/i.test(t) ||
    /morning\s+brief|dame\s+(el\s+)?brief|brief\s+me/i.test(t)
  );
}

/**
 * Fire a filler line through TTS without flipping the sphere to `speaking` —
 * the pipeline stays in `thinking`. Fire-and-forget; cues join the TTS queue
 * and play before later utterances (pending cues are dropped via clearPending).
 */
function speakCue(tts: TtsRuntime, text: string): void {
  void (async () => {
    try {
      for await (const _ev of tts.speak({ text }, {})) {
        void _ev;
      }
    } catch {
      // A cue is best-effort; never let it break the turn.
    }
  })();
}

/**
 * Voice ACK / progress cues: not on every utterance.
 * - Short courtesy replies: no cue (answer speaks alone).
 * - Tools / delegate: ACK immediately once.
 * - Think still running after DEFERRED_ACK_MS: ACK once, then progress drips.
 * Before the real answer, clearPending drops stacked progress lines; an in-flight
 * ACK finishes synthesizing, then the answer enqueues (serial synth queue).
 */
/** @internal exported for unit tests */
export function createVoiceCueController(
  tts: TtsRuntime,
  options?: { deferredAckMs?: number },
): {
  onToolOrDelegate: () => void;
  onAnswerStarted: () => void;
  dispose: () => void;
} {
  const deferredMs = options?.deferredAckMs ?? DEFERRED_ACK_MS;
  let turnDone = false;
  let ackSpoken = false;
  let cuesSpoken = 0;
  let progressTimer: ReturnType<typeof setInterval> | undefined;

  const clearProgress = (): void => {
    if (progressTimer !== undefined) {
      clearInterval(progressTimer);
      progressTimer = undefined;
    }
  };

  const startProgress = (): void => {
    if (progressTimer !== undefined || turnDone) return;
    progressTimer = setInterval(() => {
      if (turnDone || cuesSpoken >= MAX_PROGRESS_CUES) return;
      cuesSpoken += 1;
      speakCue(tts, pick(PROGRESS_LINES));
    }, PROGRESS_CUE_MS);
  };

  const speakAckOnce = (): void => {
    if (turnDone || ackSpoken) return;
    ackSpoken = true;
    speakCue(tts, pick(ACK_LINES));
    startProgress();
  };

  const deferredAck = setTimeout(() => {
    speakAckOnce();
  }, deferredMs);

  return {
    onToolOrDelegate() {
      clearTimeout(deferredAck);
      speakAckOnce();
    },
    onAnswerStarted() {
      turnDone = true;
      clearTimeout(deferredAck);
      clearProgress();
    },
    dispose() {
      turnDone = true;
      clearTimeout(deferredAck);
      clearProgress();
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
  waitForPlaybackDone: (fallbackMs: number) => Promise<void>;
}): Promise<{ thinkMs?: number; speakMs?: number }> {
  const { utterance, store, model, permissions, tts, pipeline, emit, waitForPlaybackDone } = args;
  const session = store.ensureSession();
  const project = store.project;

  const thinkStart = Date.now();
  // Keep the user utterance clean in history/UI. Language + spoken-style hints
  // go only to the model as an ephemeral system message for this turn.
  const userMessage = utterance.text.trim();
  const ephemeralSystem = [
    languageInstruction(utterance.language),
    'Your entire reply must be 3–5 short conversational sentences suitable for speech. ' +
      'No markdown, no bullets, no package.json/Dockerfile/paths, no version numbers. ' +
      'After ops_brief: spokenOutline/boardLines are FACTS only — warm opener, then facts, ' +
      'then one closing offer to dig in or take a next step. Never paste the outline verbatim, ' +
      'never end silent or with only a filler ACK. Do not invent specialist hand-offs.',
  ].join(' ');

  const cues = createVoiceCueController(tts);

  // User line was staged in onUtterance — strip it so runChat does not double it.
  const staged = store.chatHistory();
  const historyForModel =
    staged.at(-1)?.role === 'user' && staged.at(-1)?.content === userMessage
      ? staged.slice(0, -1)
      : staged;

  const signal = new AbortController().signal;
  let answer = '';
  let modelError: string | undefined;
  try {
    for await (const ev of runChat({
      ...(project !== undefined ? { project } : {}),
      sessionId: session.id,
      store,
      provider: model.provider,
      profile: model.profile,
      resolveProfile: (id) => model.resolveProfile(id),
      userMessage,
      ephemeralSystem,
      history: historyForModel,
      signal,
      permissions,
    })) {
      if (ev.type === 'text.delta') {
        if (answer === '' && ev.text.trim() !== '') {
          // First usable prose — suppress any pending deferred ACK.
          cues.onAnswerStarted();
        }
        answer += ev.text;
      }
      if (ev.type === 'error' && ev.code !== 'cancelled') {
        modelError = ev.message;
        emit({ type: 'voice.error', code: ev.code, message: ev.message });
      }
      if (ev.type === 'tool.called' || ev.type === 'agent.delegated') {
        cues.onToolOrDelegate();
      }
      if (
        ev.type === 'tool.called' ||
        ev.type === 'tool.completed' ||
        ev.type === 'audit.logged' ||
        ev.type === 'permission.requested' ||
        ev.type === 'permission.resolved' ||
        ev.type === 'permission.receipt' ||
        ev.type === 'brain.node.read' ||
        ev.type === 'brain.indexed' ||
        ev.type === 'brain.invalidated' ||
        ev.type === 'agent.delegated' ||
        ev.type === 'agent.completed' ||
        // present_result prefers onEvent over store.emitEvent — forward here
        // so voice WS still paints the HUD without a second store fan-out.
        ev.type === 'result.panel' ||
        ev.type === 'result.panel.clear'
      ) {
        emit(ev);
      }
    }
  } finally {
    cues.dispose();
  }
  // Drop stacked progress cues; let an in-flight ACK finish, then speak the answer.
  tts.clearPending();
  const thinkMs = Date.now() - thinkStart;

  // Safety net: silent on a business ask → ritual facts, then narrate warmly.
  if (answer.trim() === '' && looksLikeBusinessBriefAsk(userMessage)) {
    try {
      const ritual = await runOpsBriefRitual({
        store,
        unsolicited: false,
        refresh: true,
        signal: AbortSignal.timeout(90_000),
      });
      if (ritual.ok || ritual.spokenOutline.trim() !== '') {
        try {
          const narrated = await narrateOpsBriefSpeech({
            provider: model.provider,
            profile: model.profile,
            boardLines: ritual.boardLines,
            autonomySpoken: ritual.autonomySpoken,
            ...(ritual.unreadCount !== undefined ? { unreadCount: ritual.unreadCount } : {}),
            offerMailPreview: ritual.offerMailPreview,
            signal: AbortSignal.timeout(45_000),
          });
          if (narrated.trim() !== '') answer = narrated.trim();
        } catch {
          // Fall through to factual outline (now includes a closing offer).
        }
        if (answer.trim() === '' && ritual.spokenOutline.trim() !== '') {
          answer = ritual.spokenOutline.trim();
        }
      }
    } catch {
      // Best-effort; empty answer still returns below.
    }
  }

  // Model gateway failed (e.g. OpenCode 503) with no prose — say so instead of
  // leaving the user on a lone “On it.” ACK and an empty follow-up.
  if (answer.trim() === '' && modelError) {
    const short =
      /unavailable|503|502|429|capacity|rate.?limit/i.test(modelError)
        ? 'The model gateway is unavailable right now. Try again in a moment, or switch profile.'
        : 'I hit a model error and could not finish that. Say the word if you want a retry.';
    answer = short;
  }

  if (answer.trim() !== '') {
    store.appendAssistantNotice(answer);
  } else {
    // Keep prior behavior: a silent/cancelled turn does not leave a lone user line.
    store.dropTrailingUnansweredUser();
  }
  if (answer.trim() === '') return { thinkMs };

  const speakStart = Date.now();
  pipeline.markSpeaking(true);
  let pcmBytes = 0;
  let sampleRate = 24_000;
  try {
    // Voice channel: textForSpeech sanitizes but never truncates length; TTS
    // synthesizes sentence chunks in order (Fish/Kokoro) via the speak queue.
    for await (const ev of tts.speak(
      { text: answer },
      { signal: new AbortController().signal, forVoice: true },
    )) {
      // Events already fan out via tts.subscribe → voice emit.
      if (ev.type === 'tts.started' && typeof ev.sampleRate === 'number') {
        sampleRate = ev.sampleRate;
      } else if (ev.type === 'tts.pcm' && typeof ev.base64 === 'string') {
        // base64 → approx byte length of int16le PCM
        pcmBytes += Math.floor((ev.base64.length * 3) / 4);
      }
    }
    // Synthesis ends before the webview finishes playing. Stay in `speaking`
    // (VAD closed) until playback drains, with a PCM-duration fallback when
    // the desktop never reports (mic off / no WS client).
    const estimatedMs = Math.min(
      120_000,
      Math.ceil((pcmBytes / 2 / Math.max(1, sampleRate)) * 1000) + 800,
    );
    await waitForPlaybackDone(estimatedMs);
  } finally {
    pipeline.markSpeaking(false);
  }
  return { thinkMs, speakMs: Date.now() - speakStart };
}
