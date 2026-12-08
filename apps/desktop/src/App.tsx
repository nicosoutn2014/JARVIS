import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BackgroundJob,
  JarvisEvent,
  JarvisJob,
  AutonomyHud as AutonomyHudData,
  MailDraft,
  MailPreview,
  PermissionRequest,
  Project,
  ResultPanel,
  StatsCard,
  VoiceState,
  VoiceStatus,
} from '@jarvis/contracts';
import { BrainGraphView, type BrainMountStatus } from './brain/BrainGraphView.js';
import { createVoiceCapture, type MicPermissionState } from './voice/capture.js';
import { createPcmPlayer } from './voice/pcmPlayer.js';
import { speakViaHttp } from './voice/speakHttp.js';
import { SpeakingHalo } from './voice/SpeakingHalo.js';
import { TtsPanel } from './tts/TtsPanel.js';
import { MemoryPanel } from './memory/MemoryPanel.js';
import { DevicesPanel } from './devices/DevicesPanel.js';
import { LanPairingButton } from './devices/LanPairingButton.js';
import { ProjectBrowser } from './project/ProjectBrowser.js';
import { ChatMarkdown } from './chat/ChatMarkdown.js';
import { ChatAttachments, type TranscriptAttachment } from './chat/ChatAttachments.js';
import { ChatComposer } from './chat/ChatComposer.js';
import { PinnedSessions, type PinnedSessionSummary } from './chat/PinnedSessions.js';
import {
  ingestAttachmentFiles,
  revokePending,
  toWireAttachments,
  type PendingAttachment,
} from './chat/pending-attachments.js';
import { useChatRailLayout } from './chat/useChatRailLayout.js';
import { useStickToBottom } from './chat/useStickToBottom.js';
import { AgentRoster, type AgentInfo } from './agents/AgentRoster.js';
import { StatsHud, useStatsHudState } from './stats/StatsHud.js';
import { BackgroundJobsStrip } from './stats/BackgroundJobsStrip.js';
import { MailDraftHud } from './mail/MailDraftHud.js';
import { MailPreviewHud } from './mail/MailPreviewHud.js';
import { AutonomyHud } from './autonomy/AutonomyHud.js';
import { ResultPanelHud } from './result/ResultPanelHud.js';
import { useResultPanelSession } from './result/useResultPanelSession.js';
import { SystemVitalsHud } from './vitals/SystemVitalsHud.js';

const CORE_BASE = 'http://127.0.0.1:4820';
const CORE_WS = 'ws://127.0.0.1:4820/v1/voice/audio';
/** Mic-off typed chat: speak final assistant replies (see docs/proposals/chat-hybrid-voice.md). */
const CHAT_VOICE_STORAGE_KEY = 'jarvis.chatVoiceEnabled';

function readChatVoiceEnabled(): boolean {
  try {
    const raw = localStorage.getItem(CHAT_VOICE_STORAGE_KEY);
    if (raw === null) return true; // default on — discoverable hybrid
    return raw === '1' || raw === 'true';
  } catch {
    return true;
  }
}

interface HealthState {
  status: 'unknown' | 'checking' | 'ok' | 'unreachable';
  version?: string;
}

interface ModelHealthState {
  status: 'unknown' | 'ok' | 'down';
  detail?: string;
}

interface ActivityItem {
  id: string;
  kind: 'tool' | 'summary' | 'error' | 'plan' | 'step' | 'verify' | 'agent' | 'context';
  title: string;
  detail?: string;
  status?: string;
  durationMs?: number;
}

/** Transcript size for the next round against the budget that triggers folding. */
interface ContextPressure {
  contextChars: number;
  budget: number;
  promptTokens?: number;
}

type StreamEvent =
  | { type: 'status'; message: string }
  | { type: 'text.delta'; text: string }
  | { type: 'tool.called'; call: { id: string; toolName: string; input: unknown } }
  | {
      type: 'tool.completed';
      result: {
        toolCallId: string;
        status: string;
        output?: unknown;
        error?: string;
        durationMs: number;
      };
    }
  | { type: 'permission.requested'; request: PermissionRequest }
  | { type: 'permission.resolved'; request: PermissionRequest }
  | {
      type: 'plan.created';
      plan: {
        goal: string;
        selectedAgent: string;
        risk: string;
        steps: Array<{ id: string; title: string }>;
        successCriteria: string[];
      };
    }
  | { type: 'plan.step.started'; stepId: string; title: string }
  | { type: 'plan.step.completed'; stepId: string; title: string; ok: boolean }
  | {
      type: 'verification.completed';
      result: { outcome: 'passed' | 'failed' | 'unverified'; summary: string };
    }
  | { type: 'attachments.ready'; attachments: HistoryAttachment[] }
  | { type: 'error'; code: string; message: string }
  | { type: 'done'; finishReason: string }
  | {
      type: 'model.usage';
      latencyMs?: number;
      totalTokens?: number;
      promptTokens?: number;
      contextChars?: number;
      contextBudget?: number;
    }
  | JarvisEvent;

type PermissionDecision = 'approve_once' | 'approve_session' | 'reject' | 'cancel';

type HistoryAttachment = { id: string; name: string; kind: string };

function attachmentHref(id: string, sessionId: string | null): string {
  return sessionId
    ? `${CORE_BASE}/v1/chat/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}`
    : `${CORE_BASE}/v1/chat/attachments/${encodeURIComponent(id)}`;
}

function toTranscriptAttachment(
  a: HistoryAttachment,
  sessionId: string | null,
  previewUrl?: string,
): TranscriptAttachment {
  const href = attachmentHref(a.id, sessionId);
  return {
    id: a.id,
    name: a.name,
    kind: a.kind,
    href,
    ...(a.kind === 'image' || previewUrl
      ? { previewUrl: previewUrl ?? href }
      : {}),
  };
}

function historyToTranscript(
  msgs: Array<{ role: string; content: string; attachments?: HistoryAttachment[] }>,
  sessionId: string | null,
): Array<{
  role: string;
  content: string;
  attachments?: TranscriptAttachment[];
}> {
  return msgs
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim() !== '')
    .map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.attachments && m.attachments.length > 0
        ? { attachments: m.attachments.map((a) => toTranscriptAttachment(a, sessionId)) }
        : {}),
    }));
}

function displayUserBubble(content: string): string {
  const markers = ['\n\n[Attached files]', '\n\n[Image description]'];
  let cut = content.length;
  for (const marker of markers) {
    const idx = content.indexOf(marker);
    if (idx !== -1 && idx < cut) cut = idx;
  }
  return content.slice(0, cut);
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function pickDirectory(): Promise<string | null> {
  if (isTauriRuntime()) {
    const dialog = await import('@tauri-apps/plugin-dialog');
    const selected = await dialog.open({
      directory: true,
      multiple: false,
      title: 'Select project',
    });
    if (selected === null || selected === undefined) return null;
    if (typeof selected === 'string') return selected;
    if (Array.isArray(selected) && typeof selected[0] === 'string') return selected[0];
    return null;
  }
  const typed = window.prompt('Enter absolute project path (browser fallback)');
  if (typed === null || typed.trim() === '') return null;
  return typed.trim();
}

export function App(): React.JSX.Element {
  const [health, setHealth] = useState<HealthState>({ status: 'unknown' });
  const [modelHealth, setModelHealth] = useState<ModelHealthState>({ status: 'unknown' });
  const [project, setProject] = useState<Project | null>(null);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [status, setStatus] = useState('');
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [contextPressure, setContextPressure] = useState<ContextPressure | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingPermission, setPendingPermission] = useState<PermissionRequest | null>(null);
  const [resolvingPermission, setResolvingPermission] = useState(false);
  const [turns, setTurns] = useState(0);
  const [brainStatus, setBrainStatus] = useState<BrainMountStatus>('none');
  const [brainPath, setBrainPath] = useState<string | undefined>(undefined);
  const [ambiguousCandidates, setAmbiguousCandidates] = useState<string[]>([]);
  const [highlightedIds, setHighlightedIds] = useState<string[]>([]);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  /** Speak typed chat replies when mic is off (ignored while mic is on). */
  const [chatVoiceEnabled, setChatVoiceEnabled] = useState(readChatVoiceEnabled);
  const [voiceState, setVoiceState] = useState<VoiceState>('sleeping');
  const [micPermission, setMicPermission] = useState<MicPermissionState>('unknown');
  const [lastTranscript, setLastTranscript] = useState<string | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [transcript, setTranscript] = useState<
    Array<{
      role: string;
      content: string;
      attachments?: TranscriptAttachment[];
    }>
  >([]);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [pinnedSessions, setPinnedSessions] = useState<PinnedSessionSummary[]>([]);
  const [activePinnedId, setActivePinnedId] = useState<string | null>(null);
  const [pinning, setPinning] = useState(false);
  const chatRail = useChatRailLayout();
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [activeAgentId, setActiveAgentId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<JarvisJob[]>([]);
  const [backgroundJobs, setBackgroundJobs] = useState<BackgroundJob[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);
  const statsHud = useStatsHudState();
  const [mailDraft, setMailDraft] = useState<MailDraft | null>(null);
  const [mailPreview, setMailPreview] = useState<MailPreview | null>(null);
  const [autonomyHud, setAutonomyHud] = useState<AutonomyHudData | null>(null);
  const resultPanels = useResultPanelSession();
  /** Halo while TTS plays (voice pipeline or HTTP speak with mic off). */
  const [ttsHalo, setTtsHalo] = useState(false);
  const haloDrainTimer = useRef<number | null>(null);
  // Aborting the fetch closes the request; the core sees it and cancels the
  // model call and any running tool.
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const transcriptStick = useStickToBottom(
    transcriptRef,
    `${String(transcript.length)}:${String(answer.length)}:${busy ? '1' : '0'}`,
  );
  const chatAbort = useRef<AbortController | null>(null);
  /** Aborts in-flight HTTP TTS for a typed chat reply. */
  const chatTtsAbort = useRef<AbortController | null>(null);
  const voiceCapture = useRef<ReturnType<typeof createVoiceCapture> | null>(null);
  const pcmPlayer = useRef(createPcmPlayer());
  /** Job ids whose completion cue was already spoken (WS or HTTP poll). */
  const announcedJobs = useRef(new Set<string>());
  const ttsSampleRate = useRef(24_000);
  /** Bumps on each tts.started so a late whenDrained from a cue cannot notify done. */
  const ttsGeneration = useRef(0);

  const refreshVoiceStatus = useCallback(async () => {
    try {
      const res = await fetch(`${CORE_BASE}/v1/voice`);
      if (!res.ok) return;
      setVoiceStatus((await res.json()) as VoiceStatus);
    } catch {
      // core down
    }
  }, []);

  const beginTtsHalo = useCallback(() => {
    if (haloDrainTimer.current !== null) {
      window.clearTimeout(haloDrainTimer.current);
      haloDrainTimer.current = null;
    }
    setTtsHalo(true);
  }, []);

  const endTtsHalo = useCallback(() => {
    if (haloDrainTimer.current !== null) {
      window.clearTimeout(haloDrainTimer.current);
    }
    const tick = (): void => {
      if (pcmPlayer.current.getLevel() > 0.04) {
        haloDrainTimer.current = window.setTimeout(tick, 90);
        return;
      }
      haloDrainTimer.current = null;
      setTtsHalo(false);
    };
    haloDrainTimer.current = window.setTimeout(tick, 100);
  }, []);

  const speakCue = useCallback(
    async (text: string) => {
      await speakViaHttp(text, pcmPlayer.current, {
        onStarted: beginTtsHalo,
        onCompleted: endTtsHalo,
      });
    },
    [beginTtsHalo, endTtsHalo],
  );

  const stopChatTts = useCallback(() => {
    chatTtsAbort.current?.abort();
    chatTtsAbort.current = null;
    pcmPlayer.current.stop();
    endTtsHalo();
  }, [endTtsHalo]);

  const setChatVoicePreference = useCallback((on: boolean) => {
    setChatVoiceEnabled(on);
    try {
      localStorage.setItem(CHAT_VOICE_STORAGE_KEY, on ? '1' : '0');
    } catch {
      // private mode / quota — in-memory toggle still works this session
    }
  }, []);

  const refreshAgents = useCallback(async () => {
    try {
      const res = await fetch(`${CORE_BASE}/v1/agents`);
      if (!res.ok) return;
      const body = (await res.json()) as {
        agents?: Array<{
          id: string;
          displayName?: string;
          purpose?: string;
          model?: string;
          modelDisplayName?: string;
          provider?: string;
          modelFallback?: boolean;
        }>;
      };
      setAgents(
        (body.agents ?? []).map((a) => ({
          id: a.id,
          displayName: a.displayName ?? a.id,
          purpose: a.purpose ?? '',
          ...(typeof a.model === 'string' ? { model: a.model } : {}),
          ...(typeof a.modelDisplayName === 'string'
            ? { modelDisplayName: a.modelDisplayName }
            : {}),
          ...(typeof a.provider === 'string' ? { provider: a.provider } : {}),
          ...(typeof a.modelFallback === 'boolean' ? { modelFallback: a.modelFallback } : {}),
        })),
      );
    } catch {
      // core down — roster stays empty until reconnect
    }
  }, []);

  const checkCore = useCallback(async () => {
    setHealth({ status: 'checking' });
    try {
      const res = await fetch(`${CORE_BASE}/health`);
      const body = (await res.json()) as { status: string; version: string };
      setHealth(
        body.status === 'ok' ? { status: 'ok', version: body.version } : { status: 'unreachable' },
      );
    } catch {
      setHealth({ status: 'unreachable' });
    }

    try {
      const res = await fetch(`${CORE_BASE}/v1/model/health`);
      const body = (await res.json()) as {
        health?: { ok: boolean; model?: string; error?: string };
      };
      if (body.health?.ok) {
        setModelHealth(
          body.health.model ? { status: 'ok', detail: body.health.model } : { status: 'ok' },
        );
      } else {
        setModelHealth({
          status: 'down',
          detail: body.health?.error ?? 'Model unavailable',
        });
      }
    } catch {
      setModelHealth({ status: 'down', detail: 'Model health unreachable' });
    }

    await refreshVoiceStatus();
    await refreshAgents();
  }, [refreshAgents, refreshVoiceStatus]);

  const selectProjectPath = useCallback(async (absolutePath: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${CORE_BASE}/v1/project`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: absolutePath }),
      });
      const body = (await res.json()) as {
        project?: Project;
        brain?: {
          status: BrainMountStatus;
          brainPath?: string;
          candidates?: string[];
        };
        readyCue?: string;
        error?: string;
        message?: string;
      };
      if (!res.ok || !body.project) {
        setError(body.message ?? body.error ?? 'Failed to select project');
        return;
      }
      setProject(body.project);
      setAnswer('');
      setActivity([]);
      setHighlightedIds([]);
      const brain = body.brain ?? { status: 'none' as const };
      setBrainStatus(brain.status);
      setBrainPath(brain.brainPath);
      setAmbiguousCandidates(brain.candidates ?? []);
      // Mic off → no voice WS → play the ready cue over HTTP.
      if (!voiceEnabled && typeof body.readyCue === 'string' && body.readyCue.trim() !== '') {
        void speakCue(body.readyCue).catch(() => undefined);
      }
    } catch {
      setError('Core unreachable — run `pnpm dev:core`');
    } finally {
      setBusy(false);
    }
  }, [voiceEnabled, speakCue]);

  const confirmBrain = useCallback(
    async (nextPath: string) => {
      if (!project) return;
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`${CORE_BASE}/v1/brain`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ brainPath: nextPath }),
        });
        const body = (await res.json()) as {
          project?: Project;
          stats?: { brainPath: string };
          error?: string;
          message?: string;
        };
        if (!res.ok || !body.stats) {
          setError(body.message ?? body.error ?? 'Brain index failed');
          return;
        }
        if (body.project) setProject(body.project);
        setBrainStatus('ready');
        setBrainPath(body.stats.brainPath);
        setAmbiguousCandidates([]);
      } catch {
        setError('Core unreachable — run `pnpm dev:core`');
      } finally {
        setBusy(false);
      }
    },
    [project],
  );

  // Poll while the detached index runs so the graph can appear as soon as ready.
  useEffect(() => {
    if (brainStatus !== 'indexing') return;
    const id = window.setInterval(() => {
      void fetch(`${CORE_BASE}/v1/brain`)
        .then((r) => r.json())
        .then((body: { status?: BrainMountStatus; brainPath?: string }) => {
          if (body.status === 'ready') {
            setBrainStatus('ready');
            if (body.brainPath) setBrainPath(body.brainPath);
          } else if (body.status === 'indexing') {
            if (body.brainPath) setBrainPath(body.brainPath);
          } else if (body.status === 'failed') {
            setBrainStatus('failed');
          } else if (body.status === 'none') {
            setBrainStatus('none');
            setBrainPath(undefined);
          }
        })
        .catch(() => undefined);
    }, 700);
    return () => window.clearInterval(id);
  }, [brainStatus]);

  const refreshHistory = useCallback(async () => {
    try {
      const res = await fetch(`${CORE_BASE}/v1/chat/history`);
      if (!res.ok) return;
      const body = (await res.json()) as {
        history?: Array<{ role: string; content: string; attachments?: HistoryAttachment[] }>;
      };
      setTranscript(historyToTranscript(body.history ?? [], activePinnedId));
    } catch {
      // Transcript is a view; never block on it.
    }
  }, [activePinnedId]);

  const refreshPinnedSessions = useCallback(async () => {
    try {
      const res = await fetch(`${CORE_BASE}/v1/chat/sessions`);
      if (!res.ok) return;
      const body = (await res.json()) as { sessions?: PinnedSessionSummary[] };
      setPinnedSessions(body.sessions ?? []);
    } catch {
      // Optional chrome
    }
  }, []);

  const cancelJob = useCallback(
    async (jobId: string) => {
      setCancellingJobId(jobId);
      try {
        const res = await fetch(`${CORE_BASE}/v1/jobs/${encodeURIComponent(jobId)}/cancel`, {
          method: 'POST',
        });
        if (!res.ok) return;
        const body = (await res.json()) as { job?: JarvisJob };
        if (body.job) {
          setJobs((prev) => [body.job!, ...prev.filter((j) => j.id !== body.job!.id)]);
          setActiveAgentId('jarvis');
          void refreshHistory();
        }
      } catch {
        // core may be down
      } finally {
        setCancellingJobId(null);
      }
    },
    [refreshHistory],
  );

  const onVoiceEvent = useCallback(
    (event: unknown) => {
      if (!event || typeof event !== 'object') return;
      const ev = event as Record<string, unknown>;
      if (ev['type'] === 'voice.state' && typeof ev['state'] === 'string') {
        const next = ev['state'] as VoiceState;
        setVoiceState(next);
        // User line is persisted at think start; full turn lands before TTS.
        // thinking → show user ASAP; speaking/rest → sync assistant reply.
        if (
          next === 'thinking' ||
          next === 'speaking' ||
          next === 'follow_up_window' ||
          next === 'sleeping'
        ) {
          void refreshHistory();
        }
        if (next === 'thinking') setActiveAgentId((prev) => prev ?? 'jarvis');
        if (next === 'sleeping' || next === 'follow_up_window') setActiveAgentId(null);
      } else if (ev['type'] === 'voice.transcript') {
        const utterance = ev['utterance'];
        if (utterance && typeof utterance === 'object' && 'text' in utterance) {
          const text = (utterance as { text?: unknown }).text;
          if (typeof text === 'string' && text.trim() !== '') {
            setLastTranscript(text);
            // Optimistic — same idea as typed chat. refreshHistory on thinking
            // confirms from core; avoid a duplicate if already the last user line.
            const trimmed = text.trim();
            setTranscript((prev) => {
              const last = prev.at(-1);
              if (last?.role === 'user' && last.content === trimmed) return prev;
              return [...prev, { role: 'user', content: trimmed }];
            });
          }
        }
      } else if (ev['type'] === 'voice.error' && typeof ev['message'] === 'string') {
        setError(ev['message']);
      } else if (ev['type'] === 'tts.started' && typeof ev['sampleRate'] === 'number') {
        ttsGeneration.current += 1;
        ttsSampleRate.current = ev['sampleRate'];
        // Append when a prior utterance is still draining so ACK → answer does not cut audio.
        if (!pcmPlayer.current.hasBufferedAudio()) {
          pcmPlayer.current.reset();
        }
        beginTtsHalo();
      } else if (ev['type'] === 'tts.pcm' && typeof ev['base64'] === 'string') {
        pcmPlayer.current.enqueue(ev['base64'], ttsSampleRate.current);
      } else if (ev['type'] === 'tts.completed') {
        // Core finishes synthesizing before the webview finishes playing.
        // Notify when the speaker queue drains so voice stays in `speaking`
        // (and VAD stays closed) until the user can actually hear the end.
        const gen = ttsGeneration.current;
        void pcmPlayer.current.whenDrained(300).then(() => {
          if (gen !== ttsGeneration.current) return;
          endTtsHalo();
          voiceCapture.current?.sendControl({ type: 'tts.playback.done' });
        });
      } else if (ev['type'] === 'tts.cancel') {
        ttsGeneration.current += 1;
        pcmPlayer.current.stop();
        endTtsHalo();
        voiceCapture.current?.sendControl({ type: 'tts.playback.done' });
      } else if (ev['type'] === 'permission.requested' && ev['request'] && typeof ev['request'] === 'object') {
        setPendingPermission(ev['request'] as PermissionRequest);
        setStatus('Waiting for your approval…');
      } else if (ev['type'] === 'permission.resolved') {
        setPendingPermission(null);
      } else if (ev['type'] === 'stats.card' && ev['card'] && typeof ev['card'] === 'object') {
        statsHud.pushCard(ev['card'] as StatsCard);
      } else if (ev['type'] === 'stats.hud.clear') {
        statsHud.clear();
      } else if (
        ev['type'] === 'stats.hud.focus' &&
        typeof ev['cardId'] === 'string' &&
        ev['cardId']
      ) {
        statsHud.focus(ev['cardId']);
      } else if (ev['type'] === 'mail.draft' && ev['draft'] && typeof ev['draft'] === 'object') {
        setMailPreview(null);
        setMailDraft(ev['draft'] as MailDraft);
      } else if (ev['type'] === 'mail.draft.clear') {
        setMailDraft(null);
      } else if (
        ev['type'] === 'mail.preview' &&
        ev['preview'] &&
        typeof ev['preview'] === 'object'
      ) {
        setMailPreview(ev['preview'] as MailPreview);
      } else if (ev['type'] === 'mail.preview.clear') {
        setMailPreview(null);
      } else if (ev['type'] === 'autonomy.hud' && ev['hud'] && typeof ev['hud'] === 'object') {
        setAutonomyHud(ev['hud'] as AutonomyHudData);
      } else if (ev['type'] === 'autonomy.hud.clear') {
        setAutonomyHud(null);
      } else if (ev['type'] === 'result.panel' && ev['panel'] && typeof ev['panel'] === 'object') {
        resultPanels.pushPanel(ev['panel'] as ResultPanel);
      } else if (ev['type'] === 'result.panel.clear') {
        resultPanels.clear();
      } else if (ev['type'] === 'conversation.saved') {
        void refreshPinnedSessions();
        void refreshHistory();
        if (typeof ev['id'] === 'string') setActivePinnedId(ev['id']);
      } else if (ev['type'] === 'conversation.resumed') {
        void refreshHistory();
        if (typeof ev['id'] === 'string') setActivePinnedId(ev['id']);
        const panels = ev['resultPanels'];
        if (Array.isArray(panels)) {
          resultPanels.restoreMinimized(
            panels.filter((p): p is ResultPanel => !!p && typeof p === 'object'),
          );
        }
      } else if (
        ev['type'] === 'stats.collect.started' ||
        ev['type'] === 'stats.collected'
      ) {
        void fetch(`${CORE_BASE}/v1/background-jobs`)
          .then((r) => (r.ok ? r.json() : null))
          .then((b: { jobs?: BackgroundJob[] } | null) => {
            if (b?.jobs) setBackgroundJobs(b.jobs);
          })
          .catch(() => undefined);
      } else if (ev['type'] === 'agent.delegated' && typeof ev['agentId'] === 'string') {
        setActiveAgentId(ev['agentId']);
      } else if (ev['type'] === 'agent.completed') {
        setActiveAgentId('jarvis');
      } else if (
        ev['type'] === 'job.queued' ||
        ev['type'] === 'job.completed' ||
        ev['type'] === 'job.failed' ||
        ev['type'] === 'job.started'
      ) {
        void refreshHistory();
        const job = ev['job'];
        if (job && typeof job === 'object' && 'id' in job) {
          const next = job as JarvisJob;
          setJobs((prev) => [next, ...prev.filter((j) => j.id !== next.id)]);
          if (ev['type'] === 'job.completed' || ev['type'] === 'job.failed') {
            announcedJobs.current.add(next.id);
            setActiveAgentId('jarvis');
            if (ev['type'] === 'job.completed' && next.agentId === 'stats' && next.ok) {
              void fetch(`${CORE_BASE}/v1/stats`)
                .then((r) => r.json())
                .then((body: { snapshot?: { cards?: StatsCard[] } | null }) => {
                  for (const card of body.snapshot?.cards ?? []) {
                    statsHud.pushCard(card);
                  }
                })
                .catch(() => undefined);
            }
          }
          if (ev['type'] === 'job.started' || ev['type'] === 'job.queued') {
            setActiveAgentId(next.agentId);
          }
        }
      }
    },
    [
      refreshHistory,
      refreshPinnedSessions,
      beginTtsHalo,
      endTtsHalo,
      statsHud.pushCard,
      statsHud.clear,
      statsHud.focus,
      resultPanels.pushPanel,
      resultPanels.clear,
      resultPanels.restoreMinimized,
    ],
  );

  useEffect(() => {
    void refreshPinnedSessions();
  }, [project, refreshPinnedSessions]);

  const startVoice = useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`${CORE_BASE}/v1/voice/start`, { method: 'POST' });
      if (!res.ok) throw new Error('Voice start failed');
      const body = (await res.json()) as { state?: VoiceState };
      if (body.state) setVoiceState(body.state);
      setVoiceEnabled(true);

      voiceCapture.current?.stop();
      voiceCapture.current = createVoiceCapture({
        wsUrl: CORE_WS,
        onEvent: onVoiceEvent,
        onPermission: setMicPermission,
        onError: (message) => setError(message),
      });
      await voiceCapture.current.start();
      await refreshVoiceStatus();
    } catch (err: unknown) {
      setVoiceEnabled(false);
      setError(err instanceof Error ? err.message : 'Voice failed');
    } finally {
      setBusy(false);
    }
  }, [onVoiceEvent, refreshVoiceStatus]);

  const stopVoice = useCallback(async () => {
    voiceCapture.current?.stop();
    voiceCapture.current = null;
    setBusy(true);
    try {
      await fetch(`${CORE_BASE}/v1/voice/stop`, { method: 'POST' });
    } catch {
      // core may be down
    } finally {
      setVoiceEnabled(false);
      setVoiceState('sleeping');
      setBusy(false);
    }
  }, []);

  const toggleMic = useCallback(() => {
    if (voiceEnabled) void stopVoice();
    else void startVoice();
  }, [startVoice, stopVoice, voiceEnabled]);

  const injectWake = useCallback(async () => {
    try {
      await fetch(`${CORE_BASE}/v1/voice/wake`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ keyword: 'hey jarvis' }),
      });
    } catch {
      setError('Core unreachable');
    }
  }, []);

  const sleepVoice = useCallback(async () => {
    try {
      await fetch(`${CORE_BASE}/v1/voice/sleep`, { method: 'POST' });
      setVoiceState('sleeping');
    } catch {
      setError('Core unreachable');
    }
  }, []);

  // Hold Space ~2s to wake — only with Mic on, and never while typing in chat/inputs.
  useEffect(() => {
    if (!voiceEnabled) return;
    const HOLD_MS = 2_000;
    let timer: number | null = null;

    const clearHold = (): void => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const isTypingTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (target.isContentEditable) return true;
      return Boolean(target.closest('textarea, input, select, [contenteditable="true"]'));
    };

    const canHoldWake = (): boolean =>
      !busy &&
      (voiceState === 'sleeping' ||
        voiceState === 'follow_up_window' ||
        voiceState === 'error');

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.code !== 'Space') return;
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      if (!canHoldWake()) return;
      if (timer !== null) return;
      e.preventDefault();
      timer = window.setTimeout(() => {
        timer = null;
        void injectWake();
      }, HOLD_MS);
    };

    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.code !== 'Space') return;
      clearHold();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearHold);
    return () => {
      clearHold();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearHold);
    };
  }, [busy, injectWake, voiceEnabled, voiceState]);

  useEffect(() => {
    return () => {
      voiceCapture.current?.stop();
      pcmPlayer.current.stop();
    };
  }, []);

  // Poll jobs whenever a project is mounted (roster + mic-off TTS notices).
  // Also poll pending permissions — async jobs request approval after the chat
  // stream has closed, so the NDJSON path never surfaces the modal.
  useEffect(() => {
    announcedJobs.current.clear();
    setJobs([]);
    setBackgroundJobs([]);
  }, [project?.id]);
  useEffect(() => {
    if (!project) return;
    const tick = async (): Promise<void> => {
      try {
        const [jobsRes, permRes, bgRes] = await Promise.all([
          fetch(`${CORE_BASE}/v1/jobs`),
          fetch(`${CORE_BASE}/v1/permissions/pending`),
          fetch(`${CORE_BASE}/v1/background-jobs`),
        ]);
        if (bgRes.ok) {
          const body = (await bgRes.json()) as { jobs?: BackgroundJob[] };
          setBackgroundJobs(body.jobs ?? []);
        }
        if (jobsRes.ok) {
          const body = (await jobsRes.json()) as { jobs?: JarvisJob[] };
          const list = body.jobs ?? [];
          setJobs(list);

          const running = list.find((j) => j.status === 'queued' || j.status === 'running');
          if (running) {
            setActiveAgentId(running.agentId);
          }

          // Mic off: no voice WS, so speak completion notices over HTTP.
          if (!voiceEnabled) {
            for (const job of list) {
              if (job.status !== 'done' && job.status !== 'failed') continue;
              if (announcedJobs.current.has(job.id)) continue;
              announcedJobs.current.add(job.id);
              void refreshHistory();
              setActiveAgentId('jarvis');
              if (typeof job.notice === 'string' && job.notice.trim() !== '') {
                void speakCue(job.notice).catch(() => undefined);
              }
              if (job.agentId === 'stats' && job.status === 'done' && job.ok) {
                void fetch(`${CORE_BASE}/v1/stats`)
                  .then((r) => r.json())
                  .then((b: { snapshot?: { cards?: StatsCard[] } | null }) => {
                    for (const card of b.snapshot?.cards ?? []) {
                      statsHud.pushCard(card);
                    }
                  })
                  .catch(() => undefined);
              }
            }
          }
        }

        if (permRes.ok) {
          const body = (await permRes.json()) as { pending?: PermissionRequest[] };
          const next = body.pending?.[0] ?? null;
          setPendingPermission((prev) => {
            if (!next) return null;
            if (prev?.id === next.id) return prev;
            return next;
          });
          if (next) setStatus('Waiting for your approval…');
        }
      } catch {
        // core may be down
      }
    };
    void tick();
    const id = window.setInterval(() => {
      void tick();
    }, 1_500);
    return () => window.clearInterval(id);
  }, [voiceEnabled, project, refreshHistory, speakCue, statsHud.pushCard]);

  // Refresh agent→LLM mapping when a project is mounted (and periodically).
  useEffect(() => {
    if (!project) return;
    void refreshAgents();
    const id = window.setInterval(() => {
      void refreshAgents();
    }, 15_000);
    return () => window.clearInterval(id);
  }, [project, refreshAgents]);

  const onPickProject = useCallback(async () => {
    try {
      if (isTauriRuntime()) {
        const path = await pickDirectory();
        if (path === null) return;
        await selectProjectPath(path);
        return;
      }
      setBrowserOpen(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Directory picker failed');
    }
  }, [selectProjectPath]);

  const runNdjsonStream = useCallback(async (url: string, body: Record<string, unknown>) => {
    // New ask cancels any leftover spoken reply from the previous turn.
    stopChatTts();
    setBusy(true);
    setError(null);
    setAnswer('');
    setStatus('');
    setActivity([]);
    setContextPressure(null);
    setPendingPermission(null);
    setHighlightedIds([]);
    const controller = new AbortController();
    chatAbort.current = controller;
    let finishedClean = false;
    let spokenText = '';
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        setError(errBody.error ?? `Request failed (${res.status})`);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let text = '';
      const nextActivity: ActivityItem[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed === '') continue;
          let event: StreamEvent;
          try {
            event = JSON.parse(trimmed) as StreamEvent;
          } catch {
            continue;
          }
          if (event.type === 'attachments.ready') {
            setTranscript((prev) => {
              const next = [...prev];
              for (let i = next.length - 1; i >= 0; i--) {
                const row = next[i];
                if (row?.role !== 'user') continue;
                next[i] = {
                  ...row,
                  attachments: event.attachments.map((a) => {
                    const prior = row.attachments?.find((x) => x.name === a.name);
                    return toTranscriptAttachment(a, activePinnedId, prior?.previewUrl);
                  }),
                };
                break;
              }
              return next;
            });
          } else if (event.type === 'status') {
            setStatus(event.message);
          } else if (event.type === 'permission.requested') {
            setPendingPermission(event.request);
            setStatus('Waiting for your approval…');
          } else if (event.type === 'permission.resolved') {
            setPendingPermission(null);
          } else if (event.type === 'text.delta') {
            text += event.text;
            setAnswer(text);
            setStatus('');
          } else if (event.type === 'plan.created') {
            nextActivity.push({
              id: 'plan-' + event.plan.selectedAgent,
              kind: 'plan',
              title: `Plan → ${event.plan.selectedAgent} (${event.plan.risk})`,
              detail: event.plan.steps.map((s) => s.title).join(' → '),
              status: 'planned',
            });
            setActivity([...nextActivity]);
            setStatus(`Plan ready (${event.plan.selectedAgent})`);
          } else if (event.type === 'plan.step.started') {
            nextActivity.push({
              id: event.stepId + '-start',
              kind: 'step',
              title: event.title,
              status: 'running',
            });
            setActivity([...nextActivity]);
            setStatus(event.title);
          } else if (event.type === 'plan.step.completed') {
            nextActivity.push({
              id: event.stepId + '-done',
              kind: 'step',
              title: event.title,
              status: event.ok ? 'ok' : 'error',
            });
            setActivity([...nextActivity]);
          } else if (event.type === 'verification.completed') {
            // `unverified` gets its own label and colour: showing it as success
            // would be the false certainty the verifier exists to prevent.
            const titles = {
              passed: 'Verified',
              unverified: 'Not verified',
              failed: 'Verification failed',
            } as const;
            nextActivity.push({
              id: 'verify',
              kind: 'verify',
              title: titles[event.result.outcome],
              detail: event.result.summary,
              status: event.result.outcome === 'passed' ? 'ok' : event.result.outcome,
            });
            setActivity([...nextActivity]);
          } else if (event.type === 'agent.delegated') {
            setActiveAgentId(event.agentId);
            nextActivity.push({
              id: `agent-${event.agentId}-${String(nextActivity.length)}`,
              kind: 'agent',
              title: `Delegate → ${event.agentId}`,
              detail: event.goal,
              status: 'running',
            });
            setActivity([...nextActivity]);
            setStatus(`Running ${event.agentId}…`);
          } else if (event.type === 'agent.completed') {
            setActiveAgentId('jarvis');
            nextActivity.push({
              id: `agent-done-${event.agentId}-${String(nextActivity.length)}`,
              kind: 'agent',
              title: `${event.agentId} done`,
              ...(event.summary !== undefined ? { detail: event.summary } : {}),
              status: event.ok ? 'ok' : 'error',
            });
            setActivity([...nextActivity]);
          } else if (event.type === 'brain.node.read') {
            const id = event.node.id;
            setHighlightedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
          } else if (event.type === 'tool.called') {
            setStatus(`Running ${event.call.toolName}…`);
            nextActivity.push({
              id: event.call.id + '-call',
              kind: 'tool',
              title: event.call.toolName,
              detail: JSON.stringify(event.call.input),
              status: 'running',
            });
            setActivity([...nextActivity]);
          } else if (event.type === 'tool.completed') {
            const out =
              event.result.status === 'ok'
                ? JSON.stringify(event.result.output).slice(0, 240)
                : (event.result.error ?? event.result.status);
            nextActivity.push({
              id: event.result.toolCallId + '-done',
              kind: 'tool',
              title: 'result',
              detail: out,
              status: event.result.status,
              durationMs: event.result.durationMs,
            });
            setActivity([...nextActivity]);
          } else if (event.type === 'model.usage') {
            if (event.contextChars !== undefined && event.contextBudget !== undefined) {
              setContextPressure({
                contextChars: event.contextChars,
                budget: event.contextBudget,
                ...(event.promptTokens !== undefined ? { promptTokens: event.promptTokens } : {}),
              });
            }
          } else if (event.type === 'context.compacted') {
            nextActivity.push({
              id: `context-${String(event.totalRounds)}`,
              kind: 'context',
              title: `Compacted ${String(event.rounds)} tool round(s)`,
              detail: `${String(Math.round(event.contextChars / 1000))}k chars after folding`,
              status: 'folded',
            });
            setActivity([...nextActivity]);
          } else if (event.type === 'result.panel' && event.panel) {
            resultPanels.pushPanel(event.panel);
          } else if (event.type === 'result.panel.clear') {
            resultPanels.clear();
          } else if (event.type === 'error') {
            setError(event.message);
          } else if (event.type === 'done') {
            setStatus('');
            setActiveAgentId(null);
            // Return the graph to resting state when the answer ends.
            setHighlightedIds([]);
            if (event.finishReason !== 'cancel') {
              setTurns((n) => n + 1);
              finishedClean = true;
              spokenText = text.trim();
            }
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        setStatus('');
      } else {
        setError('Core unreachable — run `pnpm dev:core`');
      }
    } finally {
      chatAbort.current = null;
      setBusy(false);
      setStatus('');
      setActiveAgentId(null);
      void refreshHistory();
    }

    // Hybrid voice: mic off + preference on → speak the final typed reply.
    // Mic-on path already speaks via the voice WebSocket; leave it alone.
    if (
      finishedClean &&
      spokenText !== '' &&
      !voiceEnabled &&
      chatVoiceEnabled &&
      !controller.signal.aborted
    ) {
      const tts = new AbortController();
      chatTtsAbort.current = tts;
      try {
        await speakViaHttp(spokenText, pcmPlayer.current, {
          signal: tts.signal,
          onStarted: beginTtsHalo,
          onCompleted: endTtsHalo,
        });
      } catch (err: unknown) {
        if (!(err instanceof Error && err.name === 'AbortError')) {
          // TTS optional — keep the text answer even if speak fails.
        }
      } finally {
        if (chatTtsAbort.current === tts) chatTtsAbort.current = null;
      }
    }
  }, [
    activePinnedId,
    refreshHistory,
    resultPanels.pushPanel,
    resultPanels.clear,
    stopChatTts,
    voiceEnabled,
    chatVoiceEnabled,
    beginTtsHalo,
    endTtsHalo,
  ]);

  const onAsk = useCallback(async () => {
    const message = question.trim();
    if (message === '' && pendingAttachments.length === 0) {
      setError('Enter a question or attach a file');
      return;
    }
    const attachments = pendingAttachments;
    setQuestion('');
    setPendingAttachments([]);
    if (composerRef.current) composerRef.current.style.height = '';
    setTranscript((prev) => [
      ...prev,
      {
        role: 'user',
        content: message === '' ? attachments.map((a) => a.name).join(', ') : message,
        attachments: attachments.map((a) => ({
          name: a.name,
          kind: a.kind,
          ...(a.previewUrl !== undefined ? { previewUrl: a.previewUrl } : {}),
        })),
      },
    ]);
    await runNdjsonStream(`${CORE_BASE}/v1/chat`, {
      message,
      ...(attachments.length > 0 ? { attachments: await toWireAttachments(attachments) } : {}),
    });
    // select_project may have mounted a workspace during the turn.
    try {
      const res = await fetch(`${CORE_BASE}/v1/project`);
      if (res.ok) {
        const body = (await res.json()) as { project?: Project };
        if (body.project) setProject(body.project);
      }
    } catch {
      // ignore
    }
  }, [question, pendingAttachments, runNdjsonStream]);

  const onRunTask = useCallback(async () => {
    if (!project) {
      setError('Select a project first');
      return;
    }
    const goal = question.trim();
    if (goal === '') {
      setError('Enter a task goal');
      return;
    }
    setQuestion('');
    setTranscript((prev) => [...prev, { role: 'user', content: goal }]);
    await runNdjsonStream(`${CORE_BASE}/v1/tasks`, { goal });
  }, [project, question, runNdjsonStream]);

  const onCancel = useCallback(() => {
    chatAbort.current?.abort();
    stopChatTts();
    setStatus('Cancelling…');
  }, [stopChatTts]);

  const onNewConversation = useCallback(async () => {
    chatAbort.current?.abort();
    stopChatTts();
    try {
      await fetch(`${CORE_BASE}/v1/chat/history`, { method: 'DELETE' });
    } catch {
      // Clearing local view is still the right outcome if the core is down.
    }
    setTurns(0);
    setAnswer('');
    setActivity([]);
    setStatus('');
    setError(null);
    setTranscript([]);
    setActivePinnedId(null);
    setPendingAttachments((prev) => {
      revokePending(prev);
      return [];
    });
    resultPanels.clear();
  }, [resultPanels.clear, stopChatTts]);

  const onSaveConversation = useCallback(async () => {
    if (pinning) return;
    setPinning(true);
    const updating = Boolean(activePinnedId);
    try {
      const res = await fetch(`${CORE_BASE}/v1/chat/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(activePinnedId ? { id: activePinnedId } : {}),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setError(
          err.error === 'empty_conversation'
            ? 'Nothing to save yet.'
            : err.error === 'not_found'
              ? 'That pin is gone — try pin again.'
              : 'Could not save conversation.',
        );
        return;
      }
      const body = (await res.json()) as {
        session?: { id: string; title: string };
        history?: Array<{ role: string; content: string; attachments?: HistoryAttachment[] }>;
      };
      if (body.history) {
        setTranscript(historyToTranscript(body.history, body.session?.id ?? activePinnedId));
      }
      if (body.session) {
        setActivePinnedId(body.session.id);
        void speakCue(
          updating
            ? `Updated “${body.session.title}”.`
            : `Saved and pinned as “${body.session.title}”. You can reopen it from the list anytime.`,
        ).catch(() => undefined);
      }
      void refreshPinnedSessions();
    } catch {
      setError('Could not save conversation.');
    } finally {
      setPinning(false);
    }
  }, [activePinnedId, pinning, refreshPinnedSessions, speakCue]);

  const onResumeConversation = useCallback(
    async (id: string) => {
      chatAbort.current?.abort();
      stopChatTts();
      setBusy(true);
      setStatus('Catching up on that thread…');
      setError(null);
      try {
        const res = await fetch(`${CORE_BASE}/v1/chat/sessions/${encodeURIComponent(id)}/resume`, {
          method: 'POST',
        });
        if (!res.ok) {
          setError('Could not resume that conversation.');
          return;
        }
        const body = (await res.json()) as {
          session?: { id: string; title: string };
          history?: Array<{ role: string; content: string; attachments?: HistoryAttachment[] }>;
          spokenCue?: string;
          resultPanels?: ResultPanel[];
        };
        const msgs = historyToTranscript(body.history ?? [], body.session?.id ?? id);
        setTranscript(msgs);
        setTurns(Math.floor(msgs.filter((m) => m.role === 'user').length));
        setAnswer('');
        setActivity([]);
        setStatus('');
        setActivePinnedId(body.session?.id ?? id);
        if (Array.isArray(body.resultPanels) && body.resultPanels.length > 0) {
          resultPanels.restoreMinimized(body.resultPanels);
        } else {
          resultPanels.clear();
        }
        const cue =
          body.spokenCue ??
          (body.session
            ? `Let's pick up “${body.session.title}”. I've got the thread — want me to propose the next step, or will you steer?`
            : "Let's pick up where we left off. Want me to propose the next step, or will you steer?");
        void speakCue(cue).catch(() => undefined);
      } catch {
        setError('Could not resume that conversation.');
      } finally {
        setBusy(false);
        setStatus('');
      }
    },
    [speakCue, resultPanels.restoreMinimized, resultPanels.clear, stopChatTts],
  );

  const onForgetPinned = useCallback(
    async (id: string) => {
      try {
        await fetch(`${CORE_BASE}/v1/chat/sessions/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        if (activePinnedId === id) setActivePinnedId(null);
        void refreshPinnedSessions();
      } catch {
        // ignore
      }
    },
    [activePinnedId, refreshPinnedSessions],
  );

  const onResolvePermission = useCallback(
    async (decision: PermissionDecision) => {
      if (!pendingPermission) return;
      setResolvingPermission(true);
      setError(null);
      try {
        const res = await fetch(`${CORE_BASE}/v1/permissions/${pendingPermission.id}/resolve`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ decision }),
        });
        const body = (await res.json()) as { error?: string; message?: string };
        if (!res.ok) {
          setError(body.message ?? body.error ?? 'Permission resolve failed');
          return;
        }
        // Stream continues; panel clears on permission.resolved event.
        if (decision === 'reject' || decision === 'cancel') {
          setPendingPermission(null);
        }
      } catch {
        setError('Core unreachable');
      } finally {
        setResolvingPermission(false);
      }
    },
    [pendingPermission],
  );

  // Stats cards + minimized result chips share one ellipse so they never stack.
  const orbitStatsCount = statsHud.focusedId
    ? statsHud.cards.filter((c) => c.id !== statsHud.focusedId).length
    : statsHud.cards.length;
  const orbitResultCount = resultPanels.items.filter((i) => i.minimized).length;
  const orbitTotal = orbitStatsCount + orbitResultCount;

  return (
    <div
      className="app-shell"
      data-voice={voiceState}
      data-chat-focus={chatRail.focus ? 'true' : 'false'}
      style={chatRail.shellStyle}
    >
      <header className="topbar">
        <span className="brand">J.A.R.V.I.S</span>
        {project ? (
          <button
            type="button"
            className="proj-chip"
            title={project.rootPath}
            onClick={() => {
              void onPickProject();
            }}
          >
            {project.displayName}
          </button>
        ) : (
          <span className="proj-chip muted">no project</span>
        )}
        <span className="phase">Fase 12 — Subagents</span>
        <span className="topbar-spacer" />
        <LanPairingButton />
        <button
          type="button"
          className="mic-toggle"
          data-active={voiceEnabled && micPermission === 'granted' ? 'true' : 'false'}
          aria-pressed={voiceEnabled}
          title={
            voiceEnabled
              ? 'Microphone on — click to disable'
              : 'Microphone off — click to enable'
          }
          disabled={busy}
          onClick={() => {
            toggleMic();
          }}
        >
          <span className="mic-toggle-dot" aria-hidden />
          {voiceEnabled && micPermission === 'granted' ? 'Mic on' : 'Mic off'}
        </button>
        {voiceEnabled ? (
          <button
            type="button"
            className="mic-toggle wake-toggle"
            data-active={
              voiceState === 'listening' || voiceState === 'awakening' ? 'true' : 'false'
            }
            disabled={busy}
            title="Wake Jarvis now (same as Simulate). Or hold Space 2s when not typing in chat."
            onClick={() => {
              void injectWake();
            }}
          >
            Wake
          </button>
        ) : null}
        <button
          type="button"
          className="mic-toggle voice-toggle"
          data-active={
            voiceEnabled || chatVoiceEnabled ? 'true' : 'false'
          }
          data-forced={voiceEnabled ? 'true' : undefined}
          aria-pressed={voiceEnabled ? true : chatVoiceEnabled}
          title={
            voiceEnabled
              ? 'Mic on — replies already spoken via the voice pipeline'
              : chatVoiceEnabled
                ? 'Jarvis voice on — typed replies are spoken (click to silence)'
                : 'Jarvis voice off — typed chat is text only (click to speak replies)'
          }
          disabled={busy || voiceEnabled}
          onClick={() => {
            if (voiceEnabled) return;
            setChatVoicePreference(!chatVoiceEnabled);
          }}
        >
          <span className="mic-toggle-dot" aria-hidden />
          {voiceEnabled || chatVoiceEnabled ? 'Voice on' : 'Voice off'}
        </button>
        <button type="button" className="gear" onClick={() => setSettingsOpen(true)}>
          ⚙ Settings
        </button>
      </header>

      <main className="stage">
        <AgentRoster
          agents={agents}
          jobs={jobs}
          activeAgentId={activeAgentId}
          selectedAgentId={selectedAgentId}
          onSelectAgent={setSelectedAgentId}
          onCancelJob={cancelJob}
          cancellingJobId={cancellingJobId}
        />
        <StatsHud
          cards={statsHud.cards}
          focusedId={statsHud.focusedId}
          onDismiss={statsHud.dismiss}
          onClear={statsHud.clear}
          onFocus={statsHud.focus}
          onUnfocus={statsHud.unfocus}
          orbitOffset={0}
          orbitTotal={orbitTotal}
        />
        <MailPreviewHud preview={mailPreview} onDismiss={() => setMailPreview(null)} />
        <MailDraftHud draft={mailDraft} onDismiss={() => setMailDraft(null)} />
        <AutonomyHud hud={autonomyHud} onDismiss={() => setAutonomyHud(null)} />
        <ResultPanelHud
          items={resultPanels.items}
          onMinimize={resultPanels.minimize}
          onExpand={resultPanels.expand}
          onClose={resultPanels.close}
          orbitOffset={orbitStatsCount}
          orbitTotal={orbitTotal}
        />
        <SystemVitalsHud />
        <div className="orb jarvis-visual" data-voice={voiceState}>
          <div className="ring ring-outer" />
          <div className="ring ring-mid" />
          <div className="ring ring-inner" />
          <SpeakingHalo
            active={voiceState === 'speaking' || ttsHalo}
            getLevel={() => pcmPlayer.current.getLevel()}
            getSpectrum={(out) => pcmPlayer.current.getSpectrum(out)}
          />
          <div className="orb-core">
            {project && brainStatus !== 'none' ? (
              <BrainGraphView
                bare
                projectId={project.id}
                brainStatus={brainStatus}
                {...(brainPath !== undefined ? { brainPath } : {})}
                {...(ambiguousCandidates.length > 0 ? { ambiguousCandidates } : {})}
                highlightedIds={highlightedIds}
                onConfirmBrain={(path) => {
                  void confirmBrain(path);
                }}
              />
            ) : (
              <div className="orb-empty">
                <span className="wordmark">J.A.R.V.I.S</span>
                <p className="muted">
                  {project ? 'No brain indexed for this project.' : 'Select a project to begin.'}
                </p>
                {!project && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      void onPickProject();
                    }}
                  >
                    Select project
                  </button>
                )}
              </div>
            )}
          </div>
          <span className="voice-state-label">{voiceState.replaceAll('_', ' ')}</span>
        </div>
      </main>

      <aside
        className="chat-rail"
        data-focus={chatRail.focus ? 'true' : 'false'}
        aria-label="Conversation"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files?.length) return;
          e.preventDefault();
          void ingestAttachmentFiles(pendingAttachments, Array.from(e.dataTransfer.files)).then(
            (merged) => {
              if (merged.error) setError(merged.error);
              setPendingAttachments(merged.attachments);
            },
          );
        }}
      >
        <div
          className="chat-resize-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize chat panel"
          aria-valuemin={280}
          aria-valuemax={720}
          aria-valuenow={chatRail.width}
          onPointerDown={chatRail.onResizePointerDown}
        />
        <div className="chat-head">
          <span className="label">Ask Jarvis</span>
          <span className="turn-count">
            {turns === 0 ? 'new conversation' : `${turns} turn${turns === 1 ? '' : 's'} of context`}
          </span>
          <div className="chat-head-actions">
            <PinnedSessions
              sessions={pinnedSessions}
              activeId={activePinnedId}
              busy={busy}
              onResume={(id) => {
                void onResumeConversation(id);
              }}
              onForget={(id) => {
                void onForgetPinned(id);
              }}
            />
            <button
              type="button"
              className="chat-icon-btn"
              data-active={chatRail.focus ? 'true' : undefined}
              aria-label={chatRail.focus ? 'Dock chat to the side' : 'Widen chat'}
              title={
                chatRail.focus
                  ? 'Dock chat to the side (Esc)'
                  : 'Widen chat beside Jarvis for focused work'
              }
              onClick={chatRail.toggleFocus}
            >
              {chatRail.focus ? (
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z"
                  />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"
                  />
                </svg>
              )}
            </button>
            {((transcript.length > 0 && !busy) || pinning) && (
              <button
                type="button"
                className="chat-icon-btn"
                data-pinned={activePinnedId && !pinning ? 'true' : undefined}
                data-busy={pinning ? 'true' : undefined}
                aria-label={
                  pinning
                    ? 'Saving conversation'
                    : activePinnedId
                      ? 'Update pinned conversation'
                      : 'Save and pin conversation'
                }
                aria-busy={pinning}
                aria-pressed={Boolean(activePinnedId)}
                disabled={pinning}
                title={
                  pinning
                    ? 'Saving…'
                    : activePinnedId
                      ? 'Update this pin with the latest chat'
                      : 'Save and pin this conversation'
                }
                onClick={() => {
                  void onSaveConversation();
                }}
              >
                {pinning ? (
                  <span className="chat-icon-btn-spinner" aria-hidden="true" />
                ) : (
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M17 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V7l-4-4zm-5 16c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3zm3-10H5V5h10v4z"
                    />
                  </svg>
                )}
              </button>
            )}
            {turns > 0 && !busy && (
              <button
                type="button"
                className="chat-icon-btn"
                aria-label="Reset conversation"
                title="Start a new conversation"
                onClick={() => {
                  void onNewConversation();
                }}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"
                  />
                </svg>
              </button>
            )}
          </div>
        </div>
        <div
          ref={transcriptRef}
          className="transcript"
          aria-live="polite"
          onScroll={transcriptStick.onScroll}
        >
          {transcript.length === 0 && !busy && (
            <p className="muted transcript-empty">
              Say “Hey Jarvis” or type below — your words and Jarvis’s replies show up here.
            </p>
          )}
          {transcript.map((m, i) => (
            <div key={i} className={`msg msg-${m.role}`}>
              {m.attachments && m.attachments.length > 0 && (
                <ChatAttachments attachments={m.attachments} onError={setError} />
              )}
              {m.role === 'assistant' ? (
                <ChatMarkdown content={m.content} />
              ) : (
                displayUserBubble(m.content)
              )}
            </div>
          ))}
          {busy && (
            <div
              className="msg msg-assistant streaming"
              aria-live="polite"
              aria-label={status || 'Jarvis is thinking'}
            >
              {answer ? <ChatMarkdown content={answer} /> : null}
              <span className="thinking-dots" title={status || 'Thinking'}>
                <span />
                <span />
                <span />
              </span>
            </div>
          )}
        </div>
        <ChatComposer
          value={question}
          busy={busy}
          attachments={pendingAttachments}
          composerRef={composerRef}
          onChange={setQuestion}
          onAttachmentsChange={setPendingAttachments}
          onError={setError}
          onSubmit={() => {
            void onAsk();
          }}
          onCancel={onCancel}
        />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </aside>

      <BackgroundJobsStrip
        jobs={backgroundJobs}
        {...(contextPressure !== null ? { context: contextPressure } : {})}
      />

      <div
        className="drawer-scrim"
        data-open={settingsOpen ? 'true' : 'false'}
        onClick={() => setSettingsOpen(false)}
      />
      <aside className="drawer" data-open={settingsOpen ? 'true' : 'false'} aria-label="Settings">
        <div className="drawer-head">
          <h2 className="panel-title">Settings &amp; diagnostics</h2>
          <button type="button" className="linkish" onClick={() => setSettingsOpen(false)}>
            Close
          </button>
        </div>

        <section className="panel" aria-label="Core status">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void checkCore();
            }}
          >
            Check core
          </button>
          <p className="health" data-status={health.status}>
            {health.status === 'unknown' && 'Core status unknown'}
            {health.status === 'checking' && 'Checking core…'}
            {health.status === 'ok' && `Core online (v${health.version ?? '?'})`}
            {health.status === 'unreachable' && 'Core unreachable — run `pnpm dev:core`'}
          </p>
          <p
            className="health"
            data-status={
              modelHealth.status === 'ok'
                ? 'ok'
                : modelHealth.status === 'down'
                  ? 'unreachable'
                  : 'unknown'
            }
          >
            {modelHealth.status === 'unknown' && 'Model status unknown'}
            {modelHealth.status === 'ok' && `Model ready (${modelHealth.detail ?? 'local'})`}
            {modelHealth.status === 'down' &&
              `Model down — ${modelHealth.detail ?? 'check Ollama'}`}
          </p>
        </section>

        <section className="panel" aria-label="Active project">
          <div className="row">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void onPickProject();
              }}
            >
              Select project
            </button>
          </div>
          {project ? (
            <div className="project-card">
              <p className="project-name">{project.displayName}</p>
              <p className="project-path">{project.rootPath}</p>
            </div>
          ) : (
            <p className="muted">
              No project yet — ask Jarvis to open one by name, or browse folders.
            </p>
          )}
        </section>

        <section className="panel" aria-label="Voice">
          <div className="row row-between">
            <h2 className="panel-title">Voice</h2>
            <span className="muted" title="Use the Mic / Voice toggles in the top bar">
              {voiceEnabled && micPermission === 'granted'
                ? 'Mic on (top bar)'
                : chatVoiceEnabled
                  ? 'Mic off · Voice on'
                  : 'Mic off · Voice off'}
            </span>
          </div>
          <p className="muted">
            State: <strong>{voiceState}</strong>
            {micPermission !== 'unknown' ? ` · permission ${micPermission}` : ''}
            {!voiceEnabled
              ? chatVoiceEnabled
                ? ' · typed replies spoken'
                : ' · typed replies silent'
              : ''}
          </p>
          {voiceStatus && (
            <p className="muted" title="Wake / STT / TTS providers from GET /v1/voice">
              Engines:{' '}
              <span
                data-ok={
                  voiceStatus.wake.ok && voiceStatus.wake.provider !== 'mock-wake'
                    ? 'true'
                    : 'false'
                }
              >
                wake {voiceStatus.wake.provider}
                {voiceStatus.wake.provider === 'mock-wake'
                  ? ' (Simulate only — restart via ./init_jarvis)'
                  : voiceStatus.wake.ok
                    ? ''
                    : ' (fallback)'}
              </span>
              {' · '}
              <span data-ok={voiceStatus.stt.ok ? 'true' : 'false'}>
                stt {voiceStatus.stt.provider}
                {voiceStatus.stt.ok ? '' : ' (mock)'}
              </span>
              {voiceStatus.tts ? (
                <>
                  {' · '}
                  <span data-ok={voiceStatus.tts.ok ? 'true' : 'false'}>
                    tts {voiceStatus.tts.provider}
                    {voiceStatus.tts.ok ? '' : ' (down)'}
                  </span>
                </>
              ) : null}
            </p>
          )}
          {lastTranscript && (
            <p className="muted">
              Heard: <em>{lastTranscript}</em>
            </p>
          )}
          <p className="muted">
            {project
              ? 'Tip: Mic on → Wake (top bar), hold Space 2s (not while typing), or say “Hey Jarvis”. Then speak and pause.'
              : 'No project yet — Wake (or hold Space 2s), then say “open JARVIS” (or another folder name).'}
          </p>
          <div className="row">
            <button
              type="button"
              disabled={!voiceEnabled || busy}
              onClick={() => void injectWake()}
            >
              Wake / Simulate
            </button>
            <button
              type="button"
              disabled={!voiceEnabled || busy}
              onClick={() => void sleepVoice()}
            >
              Sleep
            </button>
          </div>
        </section>

        <TtsPanel busy={busy} />

        <MemoryPanel busy={busy} hasProject={Boolean(project)} />

        <DevicesPanel busy={busy} />

        <section className="panel" aria-label="Tasks">
          <h2 className="panel-title">Ask Jarvis / Run task</h2>
          <p className="muted">
            Chat lives in the right rail. Run the multi-step agent on whatever is in the chat box:
          </p>
          <button
            type="button"
            disabled={busy || !project}
            title={!project ? 'Mount a project first' : undefined}
            onClick={() => {
              void onRunTask();
            }}
          >
            Run task
          </button>
        </section>

        <section className="panel" aria-label="Activity">
          <h2 className="panel-title">Activity</h2>
          {activity.length === 0 ? (
            <p className="muted">No activity yet</p>
          ) : (
            <ul className="activity">
              {activity.map((item) => (
                <li key={item.id} data-status={item.status}>
                  <span className="activity-title">{item.title}</span>
                  {item.status && <span className="activity-status">{item.status}</span>}
                  {item.durationMs !== undefined && (
                    <span className="activity-ms">{item.durationMs}ms</span>
                  )}
                  {item.detail && <code className="activity-detail">{item.detail}</code>}
                </li>
              ))}
            </ul>
          )}
        </section>

      </aside>

      {browserOpen && (
        <div className="modal-scrim" onClick={() => setBrowserOpen(false)}>
          <div className="modal-body" onClick={(e) => e.stopPropagation()}>
            <ProjectBrowser
              open={browserOpen}
              busy={busy}
              onClose={() => setBrowserOpen(false)}
              onSelect={async (absolutePath) => {
                await selectProjectPath(absolutePath);
                setBrowserOpen(false);
              }}
            />
          </div>
        </div>
      )}

      {pendingPermission && (
        <div className="modal-scrim">
          <section className="panel permission-panel" aria-label="Permission request">
            <h2 className="panel-title">Permission required</h2>
            <p className="permission-summary">{pendingPermission.actionSummary}</p>
            <p className="muted">
              Level {pendingPermission.level}
              {pendingPermission.reversible ? ' · reversible' : ' · not easily reversible'}
            </p>
            {pendingPermission.affected.length > 0 && (
              <p className="muted">Affected: {pendingPermission.affected.join(', ')}</p>
            )}
            {pendingPermission.preview && (
              <pre className="permission-preview">{pendingPermission.preview}</pre>
            )}
            {pendingPermission.reversible &&
              (pendingPermission.level <= 1 || pendingPermission.level === 3) && (
              <p className="muted permission-hint">
                {pendingPermission.level === 3
                  ? 'Prefer Approve for session — covers all public http(s) browsing for this chat.'
                  : 'Prefer Approve for session so follow-up dig-ins in this chat do not ask again.'}
              </p>
            )}
            <div className="row permission-actions">
              {pendingPermission.reversible &&
              (pendingPermission.level <= 1 || pendingPermission.level === 3) ? (
                <>
                  <button
                    type="button"
                    className="permission-primary"
                    disabled={resolvingPermission}
                    onClick={() => {
                      void onResolvePermission('approve_session');
                    }}
                  >
                    Approve for session
                  </button>
                  <button
                    type="button"
                    disabled={resolvingPermission}
                    onClick={() => {
                      void onResolvePermission('approve_once');
                    }}
                  >
                    Approve once
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={resolvingPermission}
                    onClick={() => {
                      void onResolvePermission('approve_once');
                    }}
                  >
                    Approve once
                  </button>
                  <button
                    type="button"
                    disabled={resolvingPermission}
                    onClick={() => {
                      void onResolvePermission('approve_session');
                    }}
                  >
                    Approve for session
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={resolvingPermission}
                onClick={() => {
                  void onResolvePermission('reject');
                }}
              >
                Reject
              </button>
              <button
                type="button"
                disabled={resolvingPermission}
                onClick={() => {
                  void onResolvePermission('cancel');
                }}
              >
                Cancel
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
