import { useEffect, useState } from 'react';

export interface TranscriptAttachment {
  id?: string;
  name: string;
  kind: string;
  href?: string;
  previewUrl?: string;
}

export function ChatAttachments(props: {
  attachments: TranscriptAttachment[];
  onError?: (message: string) => void;
}) {
  const [lightbox, setLightbox] = useState<TranscriptAttachment | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setLightbox(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [lightbox]);

  const openFile = async (item: TranscriptAttachment): Promise<void> => {
    if (!item.href) {
      props.onError?.('That file is not available yet.');
      return;
    }
    const key = item.id ?? item.name;
    setOpening(key);
    try {
      const res = await fetch(`${item.href.replace(/\/$/, '')}/open`, { method: 'POST' });
      if (!res.ok) props.onError?.(`Could not open ${item.name}.`);
    } catch {
      props.onError?.(`Could not open ${item.name}.`);
    } finally {
      setOpening(null);
    }
  };

  return (
    <>
      <div className="msg-attachments">
        {props.attachments.map((a) =>
          a.kind === 'image' && (a.previewUrl || a.href) ? (
            <button
              key={a.id ?? a.name}
              type="button"
              className="msg-attachment-thumb-btn"
              title={`View ${a.name}`}
              onClick={() => setLightbox(a)}
            >
              <img
                src={a.previewUrl ?? a.href}
                alt={a.name}
                className="msg-attachment-thumb"
              />
            </button>
          ) : (
            <button
              key={a.id ?? a.name}
              type="button"
              className="msg-attachment-file"
              title={`Open ${a.name}`}
              disabled={opening === (a.id ?? a.name)}
              onClick={() => {
                void openFile(a);
              }}
            >
              {opening === (a.id ?? a.name) ? 'Opening…' : a.name}
            </button>
          ),
        )}
      </div>
      {lightbox && (
        <div
          className="attachment-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.name}
          onClick={() => setLightbox(null)}
        >
          <img
            src={lightbox.previewUrl ?? lightbox.href}
            alt={lightbox.name}
            className="attachment-lightbox-img"
            onClick={(e) => e.stopPropagation()}
          />
          <p className="attachment-lightbox-caption">{lightbox.name}</p>
        </div>
      )}
    </>
  );
}
