import { useCallback, useState } from 'react';

const CORE_HEALTH_URL = 'http://127.0.0.1:4820/health';

interface HealthState {
  status: 'unknown' | 'checking' | 'ok' | 'unreachable';
  version?: string;
}

export function App(): React.JSX.Element {
  const [health, setHealth] = useState<HealthState>({ status: 'unknown' });

  const checkCore = useCallback(async () => {
    setHealth({ status: 'checking' });
    try {
      const res = await fetch(CORE_HEALTH_URL);
      const body = (await res.json()) as { status: string; version: string };
      setHealth(
        body.status === 'ok' ? { status: 'ok', version: body.version } : { status: 'unreachable' },
      );
    } catch {
      setHealth({ status: 'unreachable' });
    }
  }, []);

  return (
    <div className="layout">
      <main className="content">
        <h1>Jarvis</h1>
        <p className="phase">Fase 0 — foundation</p>
        <button
          type="button"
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
