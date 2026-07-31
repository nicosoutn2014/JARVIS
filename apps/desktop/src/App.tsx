import { useCallback, useEffect, useRef, useState } from 'react';
import type { JarvisEvent, PermissionRequest, Project, VoiceState } from '@jarvis/contracts';
import { BrainGraphView, type BrainMountStatus } from './brain/BrainGraphView.js';
import { createVoiceCapture, type MicPermissionState } from './voice/capture.js';
import { createPcmPlayer } from './voice/pcmPlayer.js';
import { TtsPanel } from './tts/TtsPanel.js';
import { MemoryPanel } from './memory/MemoryPanel.js';

const CORE_BASE = 'http://127.0.0.1:4820';
const CORE_WS = 'ws://127.0.0.1:4820/v1/voice/audio';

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
  kind: 'tool' | 'summary' | 'error' | 'plan' | 'step' | 'verify';
  title: string;
  detail?: string;
  status?: string;
  durationMs?: number;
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
  | { type: 'error'; code: string; message: string }
  | { type: 'done'; finishReason: string }
  | { type: 'model.usage'; latencyMs?: number; totalTokens?: number }
  | JarvisEvent;

type PermissionDecision = 'approve_once' | 'approve_session' | 'reject' | 'cancel';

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
  const [pathFallback, setPathFallback] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [status, setStatus] = useState('');
  const [activity, setActivity] = useState<ActivityItem[]>([]);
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
  const [voiceState, setVoiceState] = useState<VoiceState>('sleeping');
  const [micPermission, setMicPermission] = useState<MicPermissionState>('unknown');
  const [lastTranscript, setLastTranscript] = useState<string | null>(null);
  // Aborting the fetch closes the request; the core sees it and cancels the
  // model call and any running tool.
  const chatAbort = useRef<AbortController | null>(null);
  const voiceCapture = useRef<ReturnType<typeof createVoiceCapture> | null>(null);
  const pcmPlayer = useRef(createPcmPlayer());
  const ttsSampleRate = useRef(24_000);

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
  }, []);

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
    } catch {
      setError('Core unreachable — run `pnpm dev:core`');
    } finally {
      setBusy(false);
    }
  }, []);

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

  const onVoiceEvent = useCallback((event: unknown) => {
    if (!event || typeof event !== 'object') return;
    const ev = event as Record<string, unknown>;
    if (ev['type'] === 'voice.state' && typeof ev['state'] === 'string') {
      setVoiceState(ev['state'] as VoiceState);
    } else if (ev['type'] === 'voice.transcript') {
      const utterance = ev['utterance'];
      if (utterance && typeof utterance === 'object' && 'text' in utterance) {
        const text = (utterance as { text?: unknown }).text;
        if (typeof text === 'string') setLastTranscript(text);
      }
    } else if (ev['type'] === 'voice.error' && typeof ev['message'] === 'string') {
      setError(ev['message']);
    } else if (ev['type'] === 'tts.started' && typeof ev['sampleRate'] === 'number') {
      ttsSampleRate.current = ev['sampleRate'];
      pcmPlayer.current.reset();
    } else if (ev['type'] === 'tts.pcm' && typeof ev['base64'] === 'string') {
      pcmPlayer.current.enqueue(ev['base64'], ttsSampleRate.current);
    }
  }, []);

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
    } catch (err: unknown) {
      setVoiceEnabled(false);
      setError(err instanceof Error ? err.message : 'Voice failed');
    } finally {
      setBusy(false);
    }
  }, [onVoiceEvent]);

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

  useEffect(() => {
    return () => {
      voiceCapture.current?.stop();
      pcmPlayer.current.stop();
    };
  }, []);

  const onPickProject = useCallback(async () => {
    try {
      const path = await pickDirectory();
      if (path === null) return;
      await selectProjectPath(path);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Directory picker failed');
    }
  }, [selectProjectPath]);

  const onSubmitPathFallback = useCallback(async () => {
    if (pathFallback.trim() === '') return;
    await selectProjectPath(pathFallback.trim());
  }, [pathFallback, selectProjectPath]);

  const runNdjsonStream = useCallback(async (url: string, body: Record<string, string>) => {
    setBusy(true);
    setError(null);
    setAnswer('');
    setStatus('');
    setActivity([]);
    setPendingPermission(null);
    setHighlightedIds([]);
    const controller = new AbortController();
    chatAbort.current = controller;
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
          if (event.type === 'status') {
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
          } else if (event.type === 'error') {
            setError(event.message);
          } else if (event.type === 'done') {
            setStatus('');
            // Return the graph to resting state when the answer ends.
            setHighlightedIds([]);
            if (event.finishReason !== 'cancel') setTurns((n) => n + 1);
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
    }
  }, []);

  const onAsk = useCallback(async () => {
    if (!project) {
      setError('Select a project first');
      return;
    }
    if (question.trim() === '') {
      setError('Enter a question');
      return;
    }
    await runNdjsonStream(`${CORE_BASE}/v1/chat`, { message: question });
  }, [project, question, runNdjsonStream]);

  const onRunTask = useCallback(async () => {
    if (!project) {
      setError('Select a project first');
      return;
    }
    if (question.trim() === '') {
      setError('Enter a task goal');
      return;
    }
    await runNdjsonStream(`${CORE_BASE}/v1/tasks`, { goal: question });
  }, [project, question, runNdjsonStream]);

  const onCancel = useCallback(() => {
    chatAbort.current?.abort();
    setStatus('Cancelling…');
  }, []);

  const onNewConversation = useCallback(async () => {
    chatAbort.current?.abort();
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
  }, []);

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

  return (
    <div className={brainStatus === 'none' ? 'layout' : 'layout layout-with-brain'}>
      <main className="content">
        <header className="header">
          <h1>Jarvis</h1>
          <p className="phase">Fase 9 — Git, tests & services</p>
        </header>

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
            {!isTauriRuntime() && (
              <>
                <input
                  className="path-input"
                  type="text"
                  placeholder="/absolute/path (browser fallback)"
                  value={pathFallback}
                  onChange={(e) => setPathFallback(e.target.value)}
                  disabled={busy}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void onSubmitPathFallback();
                  }}
                >
                  Use path
                </button>
              </>
            )}
          </div>
          {project ? (
            <div className="project-card">
              <p className="project-name">{project.displayName}</p>
              <p className="project-path">{project.rootPath}</p>
            </div>
          ) : (
            <p className="muted">No project selected</p>
          )}
        </section>

        {project && (
          <BrainGraphView
            projectId={project.id}
            brainStatus={brainStatus}
            {...(brainPath !== undefined ? { brainPath } : {})}
            {...(ambiguousCandidates.length > 0 ? { ambiguousCandidates } : {})}
            highlightedIds={highlightedIds}
            onConfirmBrain={(path) => {
              void confirmBrain(path);
            }}
          />
        )}

        <section className="panel" aria-label="Voice">
          <div className="row row-between">
            <h2 className="panel-title">Voice</h2>
            <span
              className="mic-privacy"
              data-active={voiceEnabled && micPermission === 'granted' ? 'true' : 'false'}
              title="Microphone privacy indicator"
            >
              {voiceEnabled && micPermission === 'granted' ? 'Mic live' : 'Mic off'}
            </span>
          </div>
          <p className="muted">
            State: <strong>{voiceState}</strong>
            {micPermission !== 'unknown' ? ` · permission ${micPermission}` : ''}
          </p>
          {lastTranscript && (
            <p className="muted">
              Heard: <em>{lastTranscript}</em>
            </p>
          )}
          <div className="row">
            {!voiceEnabled ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void startVoice();
                }}
              >
                Enable mic
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void stopVoice();
                }}
              >
                Disable mic
              </button>
            )}
            <button
              type="button"
              disabled={!voiceEnabled || busy}
              onClick={() => void injectWake()}
            >
              Simulate “Hey Jarvis”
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

        <section className="panel" aria-label="Chat">
          <div className="row row-between">
            <label className="label" htmlFor="question">
              Ask Jarvis about the project
            </label>
            <span className="turn-count">
              {turns === 0
                ? 'new conversation'
                : `${turns} turn${turns === 1 ? '' : 's'} of context`}
            </span>
          </div>
          <div className="row">
            <input
              id="question"
              className="question-input"
              type="text"
              placeholder="¿Qué hace este proyecto?"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={busy || !project}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void onAsk();
              }}
            />
            <button
              type="button"
              disabled={busy || !project}
              onClick={() => {
                void onAsk();
              }}
            >
              Ask
            </button>
            <button
              type="button"
              disabled={busy || !project}
              onClick={() => {
                void onRunTask();
              }}
            >
              Run task
            </button>
            {busy && (
              <button type="button" className="danger" onClick={onCancel}>
                Cancel
              </button>
            )}
            {!busy && turns > 0 && (
              <button
                type="button"
                onClick={() => {
                  void onNewConversation();
                }}
              >
                New conversation
              </button>
            )}
          </div>
          {(answer || busy || status) && (
            <pre className="summary">{answer || status || (busy ? 'Thinking…' : '')}</pre>
          )}
        </section>

        {pendingPermission && (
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
            <div className="row">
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
        )}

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

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </main>
      <aside className="jarvis-visual" data-voice={voiceState} aria-hidden="true">
        <div className="ring ring-outer" />
        <div className="ring ring-mid" />
        <div className="ring ring-inner" />
        <span className="wordmark">J.A.R.V.I.S</span>
        <span className="voice-state-label">{voiceState.replaceAll('_', ' ')}</span>
      </aside>
    </div>
  );
}
