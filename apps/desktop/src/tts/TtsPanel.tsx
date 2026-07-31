import { useCallback, useEffect, useRef, useState } from 'react';
import type { TtsConfig, TtsHealth, TtsTelemetryEntry } from '@jarvis/contracts';
import { createPcmPlayer } from '../voice/pcmPlayer.js';

const CORE_BASE = 'http://127.0.0.1:4820';

interface TtsPanelProps {
  busy: boolean;
}

export function TtsPanel(props: TtsPanelProps): React.JSX.Element {
  const { busy } = props;
  const [health, setHealth] = useState<TtsHealth | null>(null);
  const [config, setConfig] = useState<TtsConfig | null>(null);
  const [voices, setVoices] = useState<string[]>([]);
  const [telemetry, setTelemetry] = useState<TtsTelemetryEntry[]>([]);
  const [testText, setTestText] = useState('Systems nominal. Local voice is online.');
  const [speaking, setSpeaking] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const player = useRef(createPcmPlayer());
  const speakAbort = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${CORE_BASE}/v1/tts`);
      if (!res.ok) throw new Error('TTS status failed');
      const body = (await res.json()) as {
        config: TtsConfig;
        health: TtsHealth;
        voices: string[];
        telemetry: TtsTelemetryEntry[];
      };
      setConfig(body.config);
      setHealth(body.health);
      setVoices(body.voices);
      setTelemetry(body.telemetry);
      setError(null);
    } catch {
      setError('Core unreachable — run `pnpm dev:core`');
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      speakAbort.current?.abort();
      player.current.stop();
    };
  }, [refresh]);

  const saveConfig = useCallback(
    async (patch: Partial<TtsConfig>) => {
      const res = await fetch(`${CORE_BASE}/v1/tts/config`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const body = (await res.json()) as { config?: TtsConfig; message?: string };
      if (!res.ok || !body.config) {
        setError(body.message ?? 'Failed to save TTS config');
        return;
      }
      setConfig(body.config);
      await refresh();
    },
    [refresh],
  );

  const onSpeak = useCallback(async () => {
    if (testText.trim() === '') return;
    speakAbort.current?.abort();
    speakAbort.current = new AbortController();
    player.current.reset();
    setSpeaking(true);
    setStatus('Synthesizing…');
    setError(null);
    let sampleRate = config?.provider === 'kokoro' ? 24_000 : 24_000;
    try {
      const res = await fetch(`${CORE_BASE}/v1/tts/speak`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: testText }),
        signal: speakAbort.current.signal,
      });
      if (!res.ok || !res.body) throw new Error('Speak failed');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.trim() === '') continue;
          const ev = JSON.parse(line) as {
            type: string;
            base64?: string;
            sampleRate?: number;
            message?: string;
            latencyMs?: number;
            sentences?: number;
          };
          if (ev.type === 'tts.started' && typeof ev.sampleRate === 'number') {
            sampleRate = ev.sampleRate;
            setStatus('Speaking…');
          } else if (ev.type === 'tts.pcm' && typeof ev.base64 === 'string') {
            player.current.enqueue(ev.base64, sampleRate);
          } else if (ev.type === 'tts.completed') {
            setStatus(
              `Done · ${String(ev.latencyMs ?? 0)}ms · ${String(ev.sentences ?? 0)} sentence(s)`,
            );
          } else if (ev.type === 'tts.error') {
            setError(ev.message ?? 'TTS error');
          }
        }
      }
      await refresh();
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') setStatus('Stopped');
      else setError(err instanceof Error ? err.message : 'Speak failed');
    } finally {
      setSpeaking(false);
    }
  }, [config?.provider, refresh, testText]);

  const onStop = useCallback(() => {
    speakAbort.current?.abort();
    player.current.stop();
    player.current = createPcmPlayer();
    void fetch(`${CORE_BASE}/v1/tts/stop`, { method: 'POST' });
    setSpeaking(false);
    setStatus('Stopped');
  }, []);

  return (
    <section className="panel" aria-label="Speech">
      <div className="row row-between">
        <h2 className="panel-title">Speech (Kokoro)</h2>
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          Refresh
        </button>
      </div>
      <p className="health" data-status={health?.ok ? 'ok' : health ? 'unreachable' : 'unknown'}>
        {health?.ok
          ? `Kokoro path ready · ${health.provider} · ${health.voice ?? config?.voice ?? ''}`
          : health
            ? `TTS down — ${health.error ?? 'check local Kokoro on :8880'}`
            : 'TTS status unknown'}
      </p>
      {config && (
        <div className="row">
          <label className="label" htmlFor="tts-voice">
            Voice
          </label>
          <select
            id="tts-voice"
            className="path-input"
            value={config.voice}
            disabled={busy || speaking}
            onChange={(e) => {
              void saveConfig({ voice: e.target.value });
            }}
          >
            {[config.voice, ...voices.filter((v) => v !== config.voice)].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <label className="label" htmlFor="tts-speed">
            Speed
          </label>
          <input
            id="tts-speed"
            className="path-input"
            type="number"
            min={0.25}
            max={4}
            step={0.1}
            value={config.speed}
            disabled={busy || speaking}
            onChange={(e) => {
              const speed = Number(e.target.value);
              if (Number.isFinite(speed)) void saveConfig({ speed });
            }}
          />
        </div>
      )}
      <div className="row">
        <input
          className="question-input"
          type="text"
          value={testText}
          disabled={busy || speaking}
          onChange={(e) => setTestText(e.target.value)}
          aria-label="Test speech text"
        />
        <button type="button" disabled={busy || speaking} onClick={() => void onSpeak()}>
          Test speak
        </button>
        <button type="button" disabled={!speaking} onClick={onStop}>
          Stop
        </button>
      </div>
      {status && <p className="muted">{status}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {telemetry.length > 0 && (
        <p className="muted">
          Last:{' '}
          {telemetry[telemetry.length - 1]!.ok
            ? `ok ${String(telemetry[telemetry.length - 1]!.latencyMs)}ms`
            : telemetry[telemetry.length - 1]!.error}
        </p>
      )}
    </section>
  );
}
