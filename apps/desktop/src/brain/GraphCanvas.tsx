import { forceCollide, forceRadial } from 'd3-force';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BrainEdge, BrainNode } from '@jarvis/contracts';
import type { ForceGraphMethods, NodeObject } from 'react-force-graph-2d';
import { circleRadius } from './geometry.js';
import type { QualitySettings } from './quality.js';
import { useIdleRotation } from './useIdleRotation.js';

// Lazy so unit tests / SSR never evaluate force-graph's `window` access.
const ForceGraph2D = lazy(async () => {
  const mod = await import('react-force-graph-2d');
  return { default: mod.default };
});

export interface GraphCanvasProps {
  nodes: BrainNode[];
  edges: BrainEdge[];
  quality: QualitySettings;
  selectedId: string | null;
  highlightedIds: readonly string[];
  focusId: string | null;
  filterQuery: string;
  onSelect: (id: string | null) => void;
  resetToken: number;
}

export { circleRadius } from './geometry.js';

type FgNode = NodeObject<Record<string, unknown>> & BrainNode;
type FgLink = { source: string; target: string };

const SPIN_RAD_PER_SEC = 0.08;

export function GraphCanvas(props: GraphCanvasProps): React.JSX.Element {
  const {
    nodes,
    edges,
    quality,
    selectedId,
    highlightedIds,
    focusId,
    filterQuery,
    onSelect,
    resetToken,
  } = props;

  const wrapRef = useRef<HTMLDivElement>(null);
  const fgRef = useRef<ForceGraphMethods | undefined>(undefined);
  const [size, setSize] = useState({ w: 640, h: 400 });
  const [angle, setAngle] = useState(0);
  const angleRef = useRef(0);
  const rotation = useIdleRotation(quality.reducedMotion);
  const highlightSet = useMemo(() => new Set(highlightedIds), [highlightedIds]);
  const retrieving = highlightSet.size > 0;
  const filter = filterQuery.trim().toLowerCase();

  const labelIds = useMemo(() => {
    if (!quality.showLabels) return new Set<string>();
    return new Set(
      [...nodes]
        .sort((a, b) => b.degree - a.degree)
        .slice(0, quality.maxVisibleLabels)
        .map((n) => n.id),
    );
  }, [nodes, quality]);

  const graphData = useMemo(() => {
    const nodeIds = new Set(nodes.map((n) => n.id));
    const links: FgLink[] = [];
    const maxLinks = quality.tier === 'low' ? 800 : quality.tier === 'medium' ? 2000 : 5000;
    for (const e of edges) {
      if (!e.target || !nodeIds.has(e.source) || !nodeIds.has(e.target)) continue;
      links.push({ source: e.source, target: e.target });
      if (links.length >= maxLinks) break;
    }
    return { nodes: nodes as FgNode[], links };
  }, [nodes, edges, quality.tier]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (!cr) return;
      setSize({ w: Math.max(1, Math.floor(cr.width)), h: Math.max(1, Math.floor(cr.height)) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const apply = (): void => {
      if (cancelled) return;
      const fg = fgRef.current;
      if (!fg) {
        requestAnimationFrame(apply);
        return;
      }
      const R = circleRadius(nodes.length);
      const charge = fg.d3Force('charge');
      if (charge && typeof charge.strength === 'function') {
        charge.strength(-45);
        if (typeof charge.distanceMax === 'function') charge.distanceMax(R * 2.5);
      }
      const link = fg.d3Force('link');
      if (link && typeof link.distance === 'function') {
        link.distance(22).strength(0.08);
      }
      fg.d3Force(
        'radial',
        forceRadial(R).strength(0.55) as unknown as Parameters<typeof fg.d3Force>[1],
      );
      fg.d3Force(
        'collide',
        forceCollide(5).strength(0.7) as unknown as Parameters<typeof fg.d3Force>[1],
      );
      fg.d3ReheatSimulation();
    };
    apply();
    return () => {
      cancelled = true;
    };
  }, [nodes.length, graphData]);

  const fitView = useCallback(() => {
    const fg = fgRef.current;
    if (!fg) return;
    fg.zoomToFit(400, 48);
  }, []);

  useEffect(() => {
    angleRef.current = 0;
    setAngle(0);
    const t = window.setTimeout(fitView, 80);
    return () => window.clearTimeout(t);
  }, [resetToken, fitView]);

  useEffect(() => {
    if (nodes.length === 0) return;
    const t = window.setTimeout(fitView, 600);
    return () => window.clearTimeout(t);
  }, [nodes.length, fitView]);

  useEffect(() => {
    if (!focusId) return;
    const fg = fgRef.current;
    if (!fg) return;
    const node = graphData.nodes.find((n) => n.id === focusId);
    if (!node || node.x === undefined || node.y === undefined) return;
    fg.centerAt(node.x, node.y, 600);
    fg.zoom(3.2, 600);
  }, [focusId, graphData.nodes]);

  useEffect(() => {
    if (!rotation.autoRotate) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number): void => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      angleRef.current += SPIN_RAD_PER_SEC * dt;
      setAngle(angleRef.current);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [rotation.autoRotate]);

  const matchesFilter = useCallback(
    (n: BrainNode): boolean => {
      if (filter === '') return true;
      return (
        n.title.toLowerCase().includes(filter) ||
        n.path.toLowerCase().includes(filter) ||
        n.tags.some((tag) => tag.toLowerCase().includes(filter))
      );
    },
    [filter],
  );

  const paintNode = useCallback(
    (node: NodeObject, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const bn = node as FgNode;
      if (!matchesFilter(bn)) return;
      const x = bn.x ?? 0;
      const y = bn.y ?? 0;
      const isHi = highlightSet.has(String(bn.id));
      const isSel = selectedId === bn.id;
      const dim = retrieving && !isHi;
      const r = (isSel ? 5.5 : isHi ? 4.5 : 2.8) + Math.min(3.5, (bn.degree ?? 1) * 0.12);
      const color = isHi || isSel ? '#7ee7ff' : bn.status === 'orphan' ? '#6a8a9a' : '#35c6e8';
      ctx.globalAlpha = dim ? 0.2 : 1;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      if (isSel || isHi) {
        ctx.strokeStyle = '#cfeefb';
        ctx.lineWidth = 1.2 / globalScale;
        ctx.stroke();
      }
      if (labelIds.has(String(bn.id)) && globalScale > 0.55 && (isSel || isHi || !retrieving)) {
        const fontSize = Math.max(10, 12 / globalScale);
        ctx.font = `${String(fontSize)}px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = '#cfeefb';
        ctx.strokeStyle = '#060d16';
        ctx.lineWidth = 3 / globalScale;
        ctx.strokeText(bn.title, x, y - r - 2);
        ctx.fillText(bn.title, x, y - r - 2);
      }
      ctx.globalAlpha = 1;
    },
    [matchesFilter, highlightSet, selectedId, retrieving, labelIds],
  );

  return (
    <div className="brain-canvas-wrap" ref={wrapRef} {...rotation.containerHandlers}>
      <div
        className="brain-canvas-spin"
        style={{ transform: `rotate(${String(angle)}rad)` }}
        onPointerDown={rotation.onControlsStart}
        onPointerUp={rotation.onControlsEnd}
        onPointerCancel={rotation.onControlsEnd}
      >
        <Suspense fallback={<div className="brain-graph-loading" aria-hidden="true" />}>
          <ForceGraph2D
            ref={fgRef}
            width={size.w}
            height={size.h}
            graphData={graphData}
            backgroundColor="rgba(0,0,0,0)"
            nodeId="id"
            linkSource="source"
            linkTarget="target"
            warmupTicks={40}
            cooldownTicks={quality.tier === 'low' ? 60 : 120}
            d3AlphaDecay={0.022}
            d3VelocityDecay={0.35}
            enableNodeDrag={!quality.reducedMotion}
            nodeCanvasObjectMode={() => 'replace'}
            nodeCanvasObject={paintNode}
            nodePointerAreaPaint={(node, color, ctx) => {
              const bn = node as FgNode;
              if (!matchesFilter(bn)) return;
              const r = 4 + Math.min(3.5, (bn.degree ?? 1) * 0.12);
              ctx.beginPath();
              ctx.arc(bn.x ?? 0, bn.y ?? 0, r + 2, 0, Math.PI * 2);
              ctx.fillStyle = color;
              ctx.fill();
            }}
            nodeLabel={(n) => (n as FgNode).title}
            linkColor={() =>
              retrieving
                ? `rgba(126, 231, 255, ${String(quality.edgeOpacity * 0.35)})`
                : `rgba(27, 111, 140, ${String(quality.edgeOpacity)})`
            }
            linkWidth={0.6}
            linkVisibility={(link) => {
              if (!filter) return true;
              const s = typeof link.source === 'object' ? (link.source as FgNode) : null;
              const t = typeof link.target === 'object' ? (link.target as FgNode) : null;
              if (!s || !t) return true;
              return matchesFilter(s) && matchesFilter(t);
            }}
            onNodeClick={(node) => onSelect(String(node.id))}
            onBackgroundClick={() => onSelect(null)}
            onNodeDrag={rotation.onControlsStart}
            onNodeDragEnd={rotation.onControlsEnd}
          />
        </Suspense>
      </div>
    </div>
  );
}
