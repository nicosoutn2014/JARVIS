import { useEffect, useState, type JSX } from 'react';
import { invoke } from '@tauri-apps/api/core';

const WARN_AT = 70;
const HIGH_AT = 90;
const POLL_MS = 2000;
const SIZE = 52;
const STROKE = 3.5;
const R = (SIZE - STROKE) / 2;
const C = 2 * Math.PI * R;

export type VitalsLevel = 'calm' | 'warn' | 'high';

export function vitalsLevel(pct: number): VitalsLevel {
  if (pct >= HIGH_AT) return 'high';
  if (pct >= WARN_AT) return 'warn';
  return 'calm';
}

export function formatPct(pct: number): string {
  return `${String(Math.round(Math.min(100, Math.max(0, pct))))}%`;
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function VitalsDonut(props: {
  label: string;
  value: number;
}): JSX.Element {
  const pct = Math.min(100, Math.max(0, props.value));
  const level = vitalsLevel(pct);
  const offset = C * (1 - pct / 100);

  return (
    <div
      className="vitals-donut"
      data-level={level}
      title={`${props.label} ${formatPct(pct)}`}
    >
      <svg
        className="vitals-donut-svg"
        width={SIZE}
        height={SIZE}
        viewBox={`0 0 ${String(SIZE)} ${String(SIZE)}`}
        aria-hidden
      >
        <circle
          className="vitals-donut-track"
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={R}
          fill="none"
          strokeWidth={STROKE}
        />
        <circle
          className="vitals-donut-fill"
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={R}
          fill="none"
          strokeWidth={STROKE}
          strokeDasharray={String(C)}
          strokeDashoffset={String(offset)}
          strokeLinecap="round"
          transform={`rotate(-90 ${String(SIZE / 2)} ${String(SIZE / 2)})`}
        />
      </svg>
      <span className="vitals-donut-value" aria-hidden>
        {formatPct(pct)}
      </span>
      <span className="vitals-donut-label">{props.label}</span>
    </div>
  );
}

/**
 * Small host CPU / RAM donuts (Tauri only). Bottom-right of the stage so they
 * don't fight the agent roster or the orb. Hidden in plain Vite / browser.
 */
export function SystemVitalsHud(): JSX.Element | null {
  const [cpu, setCpu] = useState<number | null>(null);
  const [memory, setMemory] = useState<number | null>(null);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;

    const tick = async (): Promise<void> => {
      try {
        const v = await invoke<{ cpu: number; memory: number }>('system_vitals');
        if (cancelled) return;
        setCpu(v.cpu);
        setMemory(v.memory);
      } catch {
        // Command missing / ACL — stay hidden.
      }
    };

    void tick();
    const id = window.setInterval(() => {
      void tick();
    }, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  if (cpu === null || memory === null) return null;

  return (
    <div className="system-vitals" aria-label="Host CPU and memory">
      <VitalsDonut label="CPU" value={cpu} />
      <VitalsDonut label="RAM" value={memory} />
    </div>
  );
}
