import { useCallback, useState } from 'react';
import type { JarvisEvent, Project } from '@jarvis/contracts';

const CORE_BASE = 'http://127.0.0.1:4820';

interface HealthState {
  status: 'unknown' | 'checking' | 'ok' | 'unreachable';
  version?: string;
}

interface ActivityItem {
  id: string;
  kind: 'tool' | 'summary' | 'error';
  title: string;
  detail?: string;
  status?: string;
  durationMs?: number;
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

function eventsToActivity(events: JarvisEvent[]): ActivityItem[] {
  const items: ActivityItem[] = [];
  for (const event of events) {
    if (event.type === 'tool.called') {
      items.push({
        id: event.call.id + '-call',
        kind: 'tool',
        title: event.call.toolName,
        detail: JSON.stringify(event.call.input),
        status: 'running',
      });
    } else if (event.type === 'tool.completed') {
      const out =
        event.result.status === 'ok'
          ? JSON.stringify(event.result.output).slice(0, 240)
          : (event.result.error ?? event.result.status);
      items.push({
        id: event.result.toolCallId + '-done',
        kind: 'tool',
        title: 'result',
        detail: out,
        status: event.result.status,
        durationMs: event.result.durationMs,
      });
    }
  }
  return items;
}

export function App(): React.JSX.Element {
  const [health, setHealth] = useState<HealthState>({ status: 'unknown' });
  const [project, setProject] = useState<Project | null>(null);
  const [pathFallback, setPathFallback] = useState('');
  const [question, setQuestion] = useState('');
  const [summary, setSummary] = useState('');
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        error?: string;
        message?: string;
      };
      if (!res.ok || !body.project) {
        setError(body.message ?? body.error ?? 'Failed to select project');
        return;
      }
      setProject(body.project);
      setSummary('');
      setActivity([]);
    } catch {
      setError('Core unreachable — run `pnpm dev:core`');
    } finally {
      setBusy(false);
    }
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

  const onInspect = useCallback(async () => {
    if (!project) {
      setError('Select a project first');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${CORE_BASE}/v1/inspect`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question }),
      });
      const body = (await res.json()) as {
        summary?: string;
        events?: JarvisEvent[];
        error?: string;
      };
      if (!res.ok) {
        setError(body.error ?? 'Inspect failed');
        return;
      }
      setSummary(body.summary ?? '');
      setActivity(eventsToActivity(body.events ?? []));
    } catch {
      setError('Core unreachable — run `pnpm dev:core`');
    } finally {
      setBusy(false);
    }
  }, [project, question]);

  return (
    <div className="layout">
      <main className="content">
        <header className="header">
          <h1>Jarvis</h1>
          <p className="phase">Fase 1 — project sandbox (read-only)</p>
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

        <section className="panel" aria-label="Sandbox inspect">
          <label className="label" htmlFor="question">
            Ask about the project (sandbox inspect — no model yet)
          </label>
          <div className="row">
            <input
              id="question"
              className="question-input"
              type="text"
              placeholder="e.g. package.json or ¿Qué hace este proyecto?"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={busy || !project}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void onInspect();
              }}
            />
            <button
              type="button"
              disabled={busy || !project}
              onClick={() => {
                void onInspect();
              }}
            >
              Inspect
            </button>
          </div>
          {summary && <pre className="summary">{summary}</pre>}
        </section>

        <section className="panel" aria-label="Tool activity">
          <h2 className="panel-title">Tool activity</h2>
          {activity.length === 0 ? (
            <p className="muted">No tool calls yet</p>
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
      <aside className="jarvis-visual" aria-hidden="true">
        <div className="ring ring-outer" />
        <div className="ring ring-mid" />
        <div className="ring ring-inner" />
        <span className="wordmark">J.A.R.V.I.S</span>
      </aside>
    </div>
  );
}
