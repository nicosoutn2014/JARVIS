import { useCallback, useEffect, useId, useRef, useState } from 'react';
import QRCode from 'qrcode';

const CORE_BASE = 'http://127.0.0.1:4820';

interface PairingInfo {
  code: string;
  expiresAt: string;
  mobileUrl: string;
  qrPayload: string;
}

/**
 * Top-bar QR control: opens a popover with the LAN pairing QR + 6-digit code.
 */
export function LanPairingButton(): React.JSX.Element {
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pairing, setPairing] = useState<PairingInfo | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const createPairing = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${CORE_BASE}/v1/lan/pairing`, { method: 'POST' });
      if (!res.ok) throw new Error('pairing_failed');
      const body = (await res.json()) as PairingInfo;
      setPairing(body);
    } catch {
      setError('Could not create code — is core on LAN?');
      setPairing(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void createPairing();
  }, [open, createPairing]);

  useEffect(() => {
    if (!pairing?.qrPayload) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(pairing.qrPayload, {
      width: 200,
      margin: 2,
      color: { dark: '#0b1220', light: '#e8eefc' },
      errorCorrectionLevel: 'M',
    }).then((url) => {
      if (!cancelled) setQrDataUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [pairing?.qrPayload]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointer = (e: MouseEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointer);
    };
  }, [open]);

  return (
    <div className="lan-pair-btn" ref={rootRef}>
      <button
        type="button"
        className="lan-pair-trigger"
        aria-label="Pair phone with QR"
        aria-expanded={open}
        aria-controls={panelId}
        title="Pair phone (QR)"
        onClick={() => setOpen((v) => !v)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path
            fill="currentColor"
            d="M3 3h8v8H3V3zm2 2v4h4V5H5zm8-2h8v8h-8V3zm2 2v4h4V5h-4zM3 13h8v8H3v-8zm2 2v4h4v-4H5zm12-2h2v2h-2v-2zm-2 2h2v2h-2v-2zm4 0h2v2h-2v-2zm-2 2h2v2h-2v-2zm2 0h2v2h-2v-2zm-4 2h2v2h-2v-2zm2 2h2v2h-2v-2zm2 0h2v2h-2v-2zm2-4h2v2h-2v-2z"
          />
        </svg>
      </button>

      {open ? (
        <div className="lan-pair-popover" id={panelId} role="dialog" aria-label="LAN pairing">
          <header className="lan-pair-popover-head">
            <p className="lan-pair-kicker">Scan to pair</p>
            <button
              type="button"
              className="lan-pair-close"
              aria-label="Close"
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </header>
          {loading && !pairing ? <p className="muted">Creating code…</p> : null}
          {error ? <p className="error">{error}</p> : null}
          {pairing ? (
            <>
              <p className="lan-pair-code" aria-label="Pairing code">
                {pairing.code}
              </p>
              {qrDataUrl ? (
                <img
                  className="lan-pair-qr-img"
                  src={qrDataUrl}
                  alt={`QR for ${pairing.mobileUrl}`}
                  width={200}
                  height={200}
                />
              ) : null}
              <p className="muted lan-pair-url">{pairing.mobileUrl}</p>
              <p className="muted lan-pair-expires">
                Expires {new Date(pairing.expiresAt).toLocaleTimeString()}
              </p>
              <button
                type="button"
                className="lan-pair-refresh"
                disabled={loading}
                onClick={() => void createPairing()}
              >
                New code
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
