import { useEffect, type JSX } from 'react';
import type { AutonomyHud as AutonomyHudData } from '@jarvis/contracts';

export interface AutonomyHudProps {
  hud: AutonomyHudData | null;
  onDismiss: () => void;
}

/** Dismissible “While you were away” strip (max 5 lines). */
export function AutonomyHud(props: AutonomyHudProps): JSX.Element | null {
  useEffect(() => {
    if (!props.hud) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onDismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.hud, props.onDismiss]);

  if (!props.hud || props.hud.lines.length === 0) return null;

  return (
    <aside className="autonomy-hud" aria-label={props.hud.title}>
      <header className="autonomy-hud-head">
        <p className="autonomy-hud-kicker">{props.hud.title}</p>
        <button
          type="button"
          className="autonomy-hud-close"
          aria-label="Dismiss"
          onClick={props.onDismiss}
        >
          ×
        </button>
      </header>
      <ul className="autonomy-hud-list">
        {props.hud.lines.map((line, i) => (
          <li key={`${String(i)}:${line.slice(0, 24)}`}>{line}</li>
        ))}
      </ul>
    </aside>
  );
}
