import { useEffect, useMemo, useRef, useState } from 'react';
import type { BrainEdge, BrainNode } from '@jarvis/contracts';
import { layoutCacheKey } from './quality.js';
import type { LayoutRequest, LayoutResponse } from './forceLayout.worker.js';

export type Positions = Record<string, [number, number, number]>;

export function useForceLayout(
  projectId: string | undefined,
  brainPath: string | undefined,
  nodes: BrainNode[],
  edges: BrainEdge[],
): { positions: Positions; ready: boolean } {
  const [positions, setPositions] = useState<Positions>({});
  const [ready, setReady] = useState(false);
  const workerRef = useRef<Worker | null>(null);

  const signature = useMemo(
    () =>
      `${projectId ?? ''}:${brainPath ?? ''}:${nodes.map((n) => n.id).join(',')}:${String(edges.length)}`,
    [projectId, brainPath, nodes, edges],
  );

  useEffect(() => {
    if (!projectId || !brainPath || nodes.length === 0) {
      setPositions({});
      setReady(false);
      return;
    }

    const key = layoutCacheKey(
      projectId,
      brainPath,
      nodes.map((n) => n.id),
      edges.length,
    );
    try {
      const cached = localStorage.getItem(key);
      if (cached) {
        const parsed = JSON.parse(cached) as Positions;
        setPositions(parsed);
        setReady(true);
        return;
      }
    } catch {
      // ignore cache miss / quota
    }

    setReady(false);
    const worker = new Worker(new URL('./forceLayout.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    const onMessage = (ev: MessageEvent<LayoutResponse>): void => {
      if (ev.data.type !== 'layout') return;
      setPositions(ev.data.positions);
      setReady(true);
      try {
        localStorage.setItem(key, JSON.stringify(ev.data.positions));
      } catch {
        // quota — layout still works without cache
      }
    };
    worker.addEventListener('message', onMessage);

    const req: LayoutRequest = {
      type: 'layout',
      nodes: nodes.map((n) => ({ id: n.id, degree: n.degree })),
      edges: edges
        .filter((e): e is BrainEdge & { target: string } => e.target !== null && !e.broken)
        .map((e) => ({ source: e.source, target: e.target })),
      seed: hashString(signature),
    };
    worker.postMessage(req);

    return () => {
      worker.removeEventListener('message', onMessage);
      worker.terminate();
      workerRef.current = null;
    };
  }, [signature, projectId, brainPath, nodes, edges]);

  return { positions, ready };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
