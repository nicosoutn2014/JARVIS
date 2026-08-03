import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';

const CORE_BASE = 'http://127.0.0.1:4820';

interface DeviceRow {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt?: string;
}

interface PairingInfo {
  code: string;
  expiresAt: string;
  mobileUrl: string;
  qrPayload: string;
}

interface DevicesPanelProps {
  busy: boolean;
}

export function DevicesPanel(props: DevicesPanelProps): React.JSX.Element {
  const { busy } = props;
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [pairing, setPairing] = useState<PairingInfo | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${CORE_BASE}/v1/lan/devices`);
      if (!res.ok) throw new Error('devices_failed');
      const body = (await res.json()) as { devices: DeviceRow[] };
      setDevices(body.devices);
      setError(null);
    } catch {
      setError('Core unreachable — run `pnpm dev:core`');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!pairing?.qrPayload) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(pairing.qrPayload, {
      width: 220,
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

  async function createPairing(): Promise<void> {
    setStatus('Creating code…');
    const res = await fetch(`${CORE_BASE}/v1/lan/pairing`, { method: 'POST' });
    if (!res.ok) {
      setError('Could not create pairing code');
      setStatus('');
      return;
    }
    const body = (await res.json()) as PairingInfo;
    setPairing(body);
    setStatus(`Code expires at ${new Date(body.expiresAt).toLocaleTimeString()}`);
  }

  async function revoke(id: string): Promise<void> {
    await fetch(`${CORE_BASE}/v1/lan/devices/${id}`, { method: 'DELETE' });
    await refresh();
  }

  return (
    <section className="panel" aria-label="Devices">
      <div className="row row-between">
        <h2 className="panel-title">Devices (LAN)</h2>
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          Refresh
        </button>
      </div>
      <p className="muted">
        Pair a phone on your local network. The Mac stays the execution host. Default bind is
        loopback; set <code>JARVIS_CORE_HOST=lan</code> (or a private IP) to advertise on Wi‑Fi.
      </p>
      {error ? <p className="error">{error}</p> : null}
      {status ? <p className="muted">{status}</p> : null}

      <div className="row gap">
        <button type="button" disabled={busy} onClick={() => void createPairing()}>
          New pairing code
        </button>
      </div>

      {pairing ? (
        <div className="memory-section lan-pairing">
          <p>
            Code: <strong style={{ letterSpacing: '0.2em', fontSize: '1.4rem' }}>{pairing.code}</strong>
          </p>
          {qrDataUrl ? (
            <figure className="lan-qr">
              <img src={qrDataUrl} alt={`QR to open ${pairing.mobileUrl}`} width={220} height={220} />
              <figcaption className="muted">Scan with the phone camera — opens /m with the code.</figcaption>
            </figure>
          ) : null}
          <p className="muted">
            Or open <code>{pairing.mobileUrl}</code> and enter the code.
          </p>
        </div>
      ) : null}

      <div className="memory-section">
        <h3 className="label">Paired ({devices.filter((d) => !d.revokedAt).length})</h3>
        {devices.length === 0 ? (
          <p className="muted">None yet.</p>
        ) : (
          <ul className="memory-list">
            {devices.map((d) => (
              <li key={d.id} className="memory-item">
                <div className="memory-meta">
                  <span className="memory-kind">{d.revokedAt ? 'revoked' : 'active'}</span>
                  <span className="muted">{d.name}</span>
                </div>
                <p className="muted">
                  Last seen {new Date(d.lastSeenAt).toLocaleString()} · expires{' '}
                  {new Date(d.expiresAt).toLocaleDateString()}
                </p>
                {!d.revokedAt ? (
                  <button type="button" disabled={busy} onClick={() => void revoke(d.id)}>
                    Revoke
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
