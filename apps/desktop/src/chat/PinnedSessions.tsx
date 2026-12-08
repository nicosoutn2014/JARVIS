import { useEffect, useRef, useState } from 'react';

export interface PinnedSessionSummary {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
}

export function PinnedSessions(props: {
  sessions: PinnedSessionSummary[];
  activeId?: string | null;
  busy?: boolean;
  onResume: (id: string) => void;
  onForget: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (props.sessions.length === 0) return null;

  const active = props.sessions.find((s) => s.id === props.activeId);

  return (
    <div
      ref={rootRef}
      className="pinned-sessions"
      data-open={open ? 'true' : undefined}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="chat-icon-btn"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={
          active
            ? `Recents, ${props.sessions.length} saved. Current: ${active.title}`
            : `Recents, ${props.sessions.length} saved`
        }
        title={active ? `Recents · ${active.title}` : 'Recents'}
        data-active={open || active ? 'true' : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path
            fill="currentColor"
            d="M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6a7 7 0 1 1 1.95 4.76l-1.42 1.43A8.96 8.96 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z"
          />
        </svg>
        {props.sessions.length > 1 ? (
          <span className="pinned-sessions-count" aria-hidden="true">
            {props.sessions.length > 9 ? '9+' : props.sessions.length}
          </span>
        ) : null}
      </button>
      <div className="pinned-sessions-panel" role="menu" aria-label="Pinned conversations">
        <span className="pinned-sessions-label">Recents</span>
        <ul>
          {props.sessions.map((s) => (
            <li key={s.id} data-active={props.activeId === s.id ? 'true' : 'false'}>
              <button
                type="button"
                role="menuitem"
                className="pinned-session-open"
                disabled={props.busy}
                title={`Resume “${s.title}”`}
                onClick={() => {
                  setOpen(false);
                  props.onResume(s.id);
                }}
              >
                <span className="pinned-session-title">{s.title}</span>
                <span className="pinned-session-meta">
                  {s.messageCount} msg · {formatWhen(s.updatedAt)}
                </span>
              </button>
              <button
                type="button"
                className="pinned-session-forget"
                disabled={props.busy}
                aria-label={`Remove pin ${s.title}`}
                onClick={() => props.onForget(s.id)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function formatWhen(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(t);
  } catch {
    return '';
  }
}
