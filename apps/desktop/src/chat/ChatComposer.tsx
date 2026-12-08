import { useRef, useState, type RefObject } from 'react';
import type { PendingAttachment } from './pending-attachments.js';
import {
  filesFromClipboard,
  hasAttachableClipboard,
  ingestAttachmentFiles,
} from './pending-attachments.js';

export function ChatComposer(props: {
  value: string;
  busy: boolean;
  attachments: PendingAttachment[];
  composerRef: RefObject<HTMLTextAreaElement | null>;
  onChange: (value: string) => void;
  onAttachmentsChange: (items: PendingAttachment[]) => void;
  onError: (message: string | null) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const addFiles = async (files: File[]): Promise<void> => {
    if (files.length === 0) return;
    const merged = await ingestAttachmentFiles(props.attachments, files);
    if (merged.error) props.onError(merged.error);
    else props.onError(null);
    if (merged.attachments !== props.attachments) {
      props.onAttachmentsChange(merged.attachments);
    }
  };

  return (
    <div
      className="composer-wrap"
      data-drop={dragOver ? 'true' : undefined}
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        void addFiles(Array.from(e.dataTransfer.files ?? []));
      }}
    >
      {props.attachments.length > 0 && (
        <ul className="composer-chips" aria-label="Attached files">
          {props.attachments.map((item) => (
            <li key={item.id} className="composer-chip" data-kind={item.kind}>
              {item.previewUrl ? (
                <img src={item.previewUrl} alt="" className="composer-chip-thumb" />
              ) : (
                <span className="composer-chip-kind">{item.kind}</span>
              )}
              <span className="composer-chip-name">{item.name}</span>
              <button
                type="button"
                className="composer-chip-remove"
                aria-label={`Remove ${item.name}`}
                disabled={props.busy}
                onClick={() => {
                  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
                  props.onAttachmentsChange(props.attachments.filter((a) => a.id !== item.id));
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          props.onSubmit();
        }}
      >
        <input
          ref={fileRef}
          type="file"
          hidden
          multiple
          accept="image/png,image/jpeg,image/webp,image/gif,.pdf,.csv,.tsv,.xlsx"
          onChange={(e) => {
            void addFiles(Array.from(e.currentTarget.files ?? []));
            e.currentTarget.value = '';
          }}
        />
        <button
          type="button"
          className="composer-attach"
          disabled={props.busy}
          aria-label="Attach screenshot, PDF, or spreadsheet"
          title="Attach screenshot, PDF, or spreadsheet"
          onClick={() => fileRef.current?.click()}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path
              fill="currentColor"
              d="M16.5 6.5v10.2a4.5 4.5 0 1 1-9 0V6.2a3.2 3.2 0 1 1 6.4 0v9.7a1.9 1.9 0 1 1-3.8 0V7.5h1.6v8.4a.3.3 0 1 0 .6 0V6.2a1.6 1.6 0 1 0-3.2 0v10.5a2.9 2.9 0 1 0 5.8 0V6.5h1.6z"
            />
          </svg>
        </button>
        <textarea
          ref={props.composerRef}
          className="question-input composer-input"
          rows={2}
          maxLength={4_000}
          placeholder="Ask JARVIS… or paste / drop a screenshot, PDF, or spreadsheet"
          title="Enter to send · Shift+Enter for newline · Paste or drop files"
          value={props.value}
          disabled={props.busy}
          onChange={(e) => {
            props.onChange(e.target.value);
            const el = e.currentTarget;
            el.style.height = 'auto';
            el.style.height = `${String(Math.min(el.scrollHeight, 160))}px`;
          }}
          onPaste={(e) => {
            if (!hasAttachableClipboard(e.clipboardData)) return;
            e.preventDefault();
            void addFiles(filesFromClipboard(e.clipboardData));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (!props.busy) props.onSubmit();
            }
          }}
        />
        {props.busy ? (
          <button type="button" className="danger" onClick={props.onCancel}>
            Stop
          </button>
        ) : (
          <button type="submit">Ask</button>
        )}
      </form>
      {dragOver && (
        <div className="composer-drop-hint" aria-hidden="true">
          Drop to attach
        </div>
      )}
    </div>
  );
}
