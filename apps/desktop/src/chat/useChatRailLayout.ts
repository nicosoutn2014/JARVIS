import { useCallback, useEffect, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';

const WIDTH_KEY = 'jarvis.chatRailWidth';
const FOCUS_KEY = 'jarvis.chatFocus';
const DEFAULT_WIDTH = 380;
const MIN_WIDTH = 280;
const MAX_WIDTH = 720;

function readStoredWidth(): number {
  try {
    const n = Number(localStorage.getItem(WIDTH_KEY));
    // Previous default was 300 — bump once so desktop feels roomier.
    if (n === 300) return DEFAULT_WIDTH;
    if (Number.isFinite(n) && n >= MIN_WIDTH && n <= MAX_WIDTH) return Math.round(n);
  } catch {
    // ignore
  }
  return DEFAULT_WIDTH;
}

function readStoredFocus(): boolean {
  try {
    return localStorage.getItem(FOCUS_KEY) === '1';
  } catch {
    return false;
  }
}

export function useChatRailLayout() {
  const [width, setWidth] = useState(readStoredWidth);
  const [focus, setFocus] = useState(readStoredFocus);

  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      // ignore
    }
  }, [width]);

  useEffect(() => {
    try {
      localStorage.setItem(FOCUS_KEY, focus ? '1' : '0');
    } catch {
      // ignore
    }
  }, [focus]);

  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setFocus(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus]);

  const toggleFocus = useCallback(() => {
    setFocus((v) => !v);
  }, []);

  const dock = useCallback(() => {
    setFocus(false);
  }, []);

  const onResizePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = width;
      const target = e.currentTarget;
      target.setPointerCapture(e.pointerId);

      const onMove = (ev: PointerEvent): void => {
        // Dragging the left edge leftward widens the rail.
        const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startW + (startX - ev.clientX)));
        setWidth(Math.round(next));
      };
      const onUp = (ev: PointerEvent): void => {
        try {
          target.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [width],
  );

  const shellStyle = {
    '--chat-rail-width': `${String(width)}px`,
  } as CSSProperties;

  return {
    width,
    focus,
    shellStyle,
    toggleFocus,
    dock,
    onResizePointerDown,
  };
}
