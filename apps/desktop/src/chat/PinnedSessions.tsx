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
  if (props.sessions.length === 0) return null;
  return (
    <div className="pinned-sessions" aria-label="Pinned conversations">
      <span className="pinned-sessions-label">Recents</span>
      <ul>
        {props.sessions.map((s) => (
          <li key={s.id} data-active={props.activeId === s.id ? 'true' : 'false'}>
            <button
              type="button"
              className="pinned-session-open"
              disabled={props.busy}
              title={`Resume “${s.title}”`}
              onClick={() => props.onResume(s.id)}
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
