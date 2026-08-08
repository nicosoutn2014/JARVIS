import { useCallback, useState } from 'react';
import type { ResultPanel } from '@jarvis/contracts';

export interface SessionResultItem {
  id: string;
  panel: ResultPanel;
  minimized: boolean;
}

const MAX_PANELS = 8;

function newId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `rp-${String(Date.now())}-${String(Math.random()).slice(2, 8)}`;
}

export function useResultPanelSession(): {
  items: SessionResultItem[];
  pushPanel: (panel: ResultPanel) => void;
  /** Restore saved panels as minimized orbit chips (resume pinned chat). */
  restoreMinimized: (panels: ResultPanel[], ids?: Array<string | undefined>) => void;
  minimize: (id: string) => void;
  expand: (id: string) => void;
  close: (id: string) => void;
  clear: () => void;
} {
  const [items, setItems] = useState<SessionResultItem[]>([]);

  const pushPanel = useCallback((panel: ResultPanel) => {
    setItems((prev) => {
      // New show → dock it expanded; tuck prior expanded panels into the orbit.
      const tucked = prev.map((item) =>
        item.minimized ? item : { ...item, minimized: true },
      );
      const next: SessionResultItem[] = [
        ...tucked,
        { id: newId(), panel, minimized: false },
      ];
      if (next.length <= MAX_PANELS) return next;
      // Drop oldest minimized first; never drop the newest expanded.
      const newest = next.at(-1)!;
      const rest = next.slice(0, -1);
      const minimized = rest.filter((i) => i.minimized);
      const expanded = rest.filter((i) => !i.minimized);
      const keepMin = minimized.slice(-(MAX_PANELS - 1 - expanded.length));
      return [...keepMin, ...expanded, newest].slice(-MAX_PANELS);
    });
  }, []);

  const restoreMinimized = useCallback(
    (panels: ResultPanel[], ids?: Array<string | undefined>) => {
      setItems(
        panels.slice(0, MAX_PANELS).map((panel, i) => ({
          id: ids?.[i]?.trim() || newId(),
          panel,
          minimized: true,
        })),
      );
    },
    [],
  );

  const minimize = useCallback((id: string) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, minimized: true } : item)),
    );
  }, []);

  const expand = useCallback((id: string) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, minimized: false } : item)),
    );
  }, []);

  const close = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clear = useCallback(() => {
    setItems([]);
  }, []);

  return { items, pushPanel, restoreMinimized, minimize, expand, close, clear };
}
