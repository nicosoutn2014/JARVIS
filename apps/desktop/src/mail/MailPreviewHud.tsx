import { useEffect, type JSX } from 'react';
import type { MailPreview } from '@jarvis/contracts';

export interface MailPreviewHudProps {
  preview: MailPreview | null;
  onDismiss: () => void;
}

function formatWhen(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(t);
  } catch {
    return iso;
  }
}

/** Prefer display name; fall back to bare address. */
export function formatFrom(from: string): string {
  const named = /^(.*?)\s*<([^>]+)>\s*$/.exec(from.trim());
  if (named) {
    const name = named[1]!.replace(/^["']|["']$/g, '').trim();
    if (name) return name;
    return named[2]!;
  }
  return from.trim();
}

/**
 * Cinematic stack of inbound mail cards (max 4). Dismiss via ESC / backdrop.
 */
export function MailPreviewHud(props: MailPreviewHudProps): JSX.Element | null {
  useEffect(() => {
    if (!props.preview) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onDismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [props.preview, props.onDismiss]);

  if (!props.preview || props.preview.messages.length === 0) return null;
  const p = props.preview;
  const more = Math.max(0, p.totalMatching - p.messages.length);

  return (
    <div className="mail-preview-hud" aria-label="Mail preview" data-open="1">
      <button
        type="button"
        className="mail-preview-backdrop"
        aria-label="Hide mail preview"
        onClick={props.onDismiss}
      />
      <div className="mail-preview-panel">
        <header className="mail-preview-head">
          <div>
            <p className="mail-preview-kicker">{p.title}</p>
            <p className="mail-preview-count">
              Showing {p.messages.length}
              {more > 0 ? ` of ${p.totalMatching}` : ''}
              {more > 0 ? ` · +${more} more not shown` : ''}
            </p>
          </div>
          <button
            type="button"
            className="mail-preview-close"
            aria-label="Hide mail preview"
            onClick={props.onDismiss}
          >
            ×
          </button>
        </header>
        <ul className="mail-preview-list">
          {p.messages.map((m, i) => (
            <li
              key={`${m.account}:${m.uid}`}
              className="mail-preview-card"
              style={{ animationDelay: `${i * 70}ms` }}
            >
              <div className="mail-preview-card-top">
                <span className="mail-preview-from" title={m.from}>
                  {formatFrom(m.from)}
                </span>
                <time className="mail-preview-date" dateTime={m.date}>
                  {formatWhen(m.date)}
                </time>
              </div>
              <p className="mail-preview-subject">{m.subject}</p>
              <p className="mail-preview-snippet">{m.snippet}</p>
              {m.unseen ? <span className="mail-preview-badge">Unread</span> : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
