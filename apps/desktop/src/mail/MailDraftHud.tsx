import { useEffect, type JSX } from 'react';
import type { MailDraft } from '@jarvis/contracts';

export interface MailDraftHudProps {
  draft: MailDraft | null;
  onDismiss: () => void;
}

/**
 * Cinematic mail draft preview (no action buttons — confirm via Jarvis voice/chat).
 */
export function MailDraftHud(props: MailDraftHudProps): JSX.Element | null {
  useEffect(() => {
    if (!props.draft) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onDismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [props.draft, props.onDismiss]);

  if (!props.draft) return null;
  const d = props.draft;
  const sig = d.signature;
  const imageSrc =
    sig.kind === 'image' && sig.imageBase64
      ? `data:${sig.imageMime ?? 'image/png'};base64,${sig.imageBase64}`
      : null;

  return (
    <div className="mail-draft-hud" aria-label="Mail draft preview" data-open="1">
      <button
        type="button"
        className="mail-draft-backdrop"
        aria-label="Hide draft preview"
        onClick={props.onDismiss}
      />
      <article className="mail-draft-card">
        <header className="mail-draft-head">
          <p className="mail-draft-kicker">Draft reply — say “send it” or ask for changes</p>
          <button
            type="button"
            className="mail-draft-close"
            aria-label="Hide draft preview"
            onClick={props.onDismiss}
          >
            ×
          </button>
        </header>
        <dl className="mail-draft-meta">
          <div>
            <dt>From</dt>
            <dd>{d.account}</dd>
          </div>
          <div>
            <dt>To</dt>
            <dd>{d.to}</dd>
          </div>
          <div>
            <dt>Subject</dt>
            <dd>{d.subject}</dd>
          </div>
        </dl>
        <pre className="mail-draft-body">{d.body}</pre>
        <div className="mail-draft-signature" data-kind={sig.kind}>
          {imageSrc ? (
            <img src={imageSrc} alt="Email signature" className="mail-draft-signature-img" />
          ) : (
            <pre className="mail-draft-signature-text">{sig.text}</pre>
          )}
        </div>
      </article>
    </div>
  );
}
