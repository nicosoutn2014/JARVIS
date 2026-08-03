import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BrainEdge, BrainIndexStats, BrainNode } from '@jarvis/contracts';
import { GraphCanvas } from './GraphCanvas.js';
import { resolveQuality } from './quality.js';

const CORE_BASE = 'http://127.0.0.1:4820';

export type BrainMountStatus = 'none' | 'indexing' | 'ready' | 'ambiguous' | 'failed';

export interface BrainGraphViewProps {
  projectId: string;
  brainStatus: BrainMountStatus;
  brainPath?: string;
  ambiguousCandidates?: string[];
  highlightedIds: readonly string[];
  onConfirmBrain: (path: string) => void;
  /** Render just the graph canvas (no panel chrome / toolbar) — used inside the orb. */
  bare?: boolean;
}

interface GraphPayload {
  status: string;
  brainPath?: string;
  stats?: BrainIndexStats;
  nodes: BrainNode[];
  edges: BrainEdge[];
  truncated: boolean;
}

export function BrainGraphView(props: BrainGraphViewProps): React.JSX.Element | null {
  const {
    projectId,
    brainStatus,
    brainPath,
    ambiguousCandidates,
    highlightedIds,
    onConfirmBrain,
    bare,
  } = props;

  const [nodes, setNodes] = useState<BrainNode[]>([]);
  const [edges, setEdges] = useState<BrainEdge[]>([]);
  const [stats, setStats] = useState<BrainIndexStats | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [neighborsOnly, setNeighborsOnly] = useState(false);
  const [resetToken, setResetToken] = useState(0);
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [width, setWidth] = useState(typeof window !== 'undefined' ? window.innerWidth : 1200);

  // Ambiguity is the only time we ask — never for "no brain".
  if (brainStatus === 'none') return null;

  if (brainStatus === 'ambiguous') {
    return (
      <section className="panel brain-panel" aria-label="Brain">
        <h2 className="panel-title">Brain</h2>
        <p className="muted">
          Several plausible brain roots were found. Choose one — mounting the wrong tree is worse
          than asking.
        </p>
        <ul className="activity">
          {(ambiguousCandidates ?? []).map((path) => (
            <li key={path}>
              <button type="button" onClick={() => onConfirmBrain(path)}>
                Use {path}
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  if (brainStatus === 'failed') {
    return null;
  }

  return (
    <BrainGraphReady
      projectId={projectId}
      brainStatus={brainStatus === 'indexing' ? 'indexing' : 'ready'}
      bare={bare === true}
      {...(brainPath !== undefined ? { brainPath } : {})}
      highlightedIds={highlightedIds}
      nodes={nodes}
      setNodes={setNodes}
      edges={edges}
      setEdges={setEdges}
      stats={stats}
      setStats={setStats}
      truncated={truncated}
      setTruncated={setTruncated}
      selectedId={selectedId}
      setSelectedId={setSelectedId}
      focusId={focusId}
      setFocusId={setFocusId}
      filterQuery={filterQuery}
      setFilterQuery={setFilterQuery}
      neighborsOnly={neighborsOnly}
      setNeighborsOnly={setNeighborsOnly}
      resetToken={resetToken}
      setResetToken={setResetToken}
      fallbackOpen={fallbackOpen}
      setFallbackOpen={setFallbackOpen}
      width={width}
      setWidth={setWidth}
    />
  );
}

interface ReadyProps {
  projectId: string;
  brainStatus: 'indexing' | 'ready';
  bare: boolean;
  brainPath?: string;
  highlightedIds: readonly string[];
  nodes: BrainNode[];
  setNodes: (n: BrainNode[]) => void;
  edges: BrainEdge[];
  setEdges: (e: BrainEdge[]) => void;
  stats: BrainIndexStats | null;
  setStats: (s: BrainIndexStats | null) => void;
  truncated: boolean;
  setTruncated: (v: boolean) => void;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  focusId: string | null;
  setFocusId: (id: string | null) => void;
  filterQuery: string;
  setFilterQuery: (q: string) => void;
  neighborsOnly: boolean;
  setNeighborsOnly: (v: boolean) => void;
  resetToken: number;
  setResetToken: (n: number) => void;
  fallbackOpen: boolean;
  setFallbackOpen: (v: boolean) => void;
  width: number;
  setWidth: (n: number) => void;
}

function BrainGraphReady(props: ReadyProps): React.JSX.Element {
  const {
    bare,
    brainStatus,
    highlightedIds,
    nodes,
    setNodes,
    edges,
    setEdges,
    stats,
    setStats,
    truncated,
    setTruncated,
    selectedId,
    setSelectedId,
    focusId,
    setFocusId,
    filterQuery,
    setFilterQuery,
    neighborsOnly,
    setNeighborsOnly,
    resetToken,
    setResetToken,
    fallbackOpen,
    setFallbackOpen,
    width,
    setWidth,
  } = props;

  const loadGraph = useCallback(async () => {
    const res = await fetch(`${CORE_BASE}/v1/brain/graph`);
    if (!res.ok) return;
    const body = (await res.json()) as GraphPayload;
    if (body.status === 'ready') {
      setNodes(body.nodes);
      setEdges(body.edges);
      setTruncated(body.truncated);
      if (body.stats) setStats(body.stats);
    } else if (body.status === 'indexing' && body.nodes.length > 0) {
      // Warm / in-progress index: show what we have so the graph builds up.
      setNodes(body.nodes);
      setEdges(body.edges);
      setTruncated(body.truncated);
      if (body.stats) setStats(body.stats);
    }
  }, [setNodes, setEdges, setTruncated, setStats]);

  useEffect(() => {
    void loadGraph();
    if (brainStatus !== 'indexing') return;
    const id = window.setInterval(() => {
      void loadGraph();
      void fetch(`${CORE_BASE}/v1/brain`)
        .then((r) => r.json())
        .then((body: { status?: string }) => {
          if (body.status === 'ready') void loadGraph();
        })
        .catch(() => undefined);
    }, 800);
    return () => window.clearInterval(id);
  }, [brainStatus, loadGraph]);

  useEffect(() => {
    const onResize = (): void => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [setWidth]);

  const quality = useMemo(() => resolveQuality(nodes.length, width), [nodes.length, width]);

  const visibleEdges = useMemo(() => {
    if (!neighborsOnly || !selectedId) return edges;
    return edges.filter((e) => e.source === selectedId || e.target === selectedId);
  }, [edges, neighborsOnly, selectedId]);

  const selected = selectedId ? nodes.find((n) => n.id === selectedId) : undefined;

  // Bare mode: just the living graph, no panel/toolbar — it lives inside the orb.
  if (bare) {
    if (brainStatus === 'indexing' && nodes.length === 0) {
      return (
        <div className="brain-indexing bare" aria-live="polite">
          <div className="brain-indexing-pulse" />
        </div>
      );
    }
    return (
      <GraphCanvas
        nodes={nodes}
        edges={visibleEdges}
        quality={quality}
        selectedId={selectedId}
        highlightedIds={highlightedIds}
        focusId={focusId}
        filterQuery={filterQuery}
        onSelect={setSelectedId}
        resetToken={resetToken}
      />
    );
  }

  return (
    <section className="panel brain-panel" aria-label="Brain graph">
      <div className="row row-between">
        <h2 className="panel-title">Brain</h2>
        <span className="muted">
          {brainStatus === 'indexing' && nodes.length === 0
            ? 'Indexing…'
            : stats
              ? `${String(stats.noteCount)} notes · ${String(stats.edgeCount)} links`
              : `${String(nodes.length)} notes`}
          {truncated ? ' · truncated' : ''}
        </span>
      </div>

      <div className="row brain-toolbar">
        <input
          className="path-input"
          type="search"
          placeholder="Filter notes…"
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
          aria-label="Filter brain notes"
        />
        <button
          type="button"
          disabled={!selectedId}
          onClick={() => setNeighborsOnly(!neighborsOnly)}
          aria-pressed={neighborsOnly}
        >
          {neighborsOnly ? 'Show all' : 'Neighbors'}
        </button>
        <button type="button" disabled={!selectedId} onClick={() => setFocusId(selectedId)}>
          Focus
        </button>
        <button
          type="button"
          onClick={() => {
            setSelectedId(null);
            setFocusId(null);
            setNeighborsOnly(false);
            setFilterQuery('');
            setResetToken(resetToken + 1);
          }}
        >
          Reset view
        </button>
        <button type="button" onClick={() => setFallbackOpen(!fallbackOpen)}>
          {fallbackOpen ? 'Hide list' : 'List view'}
        </button>
      </div>

      {brainStatus === 'indexing' && nodes.length === 0 ? (
        <div className="brain-indexing" aria-live="polite">
          <div className="brain-indexing-pulse" />
          <p className="muted">Building the graph while the vault indexes…</p>
        </div>
      ) : (
        <GraphCanvas
          nodes={nodes}
          edges={visibleEdges}
          quality={quality}
          selectedId={selectedId}
          highlightedIds={highlightedIds}
          focusId={focusId}
          filterQuery={filterQuery}
          onSelect={setSelectedId}
          resetToken={resetToken}
        />
      )}

      {selected && (
        <p className="muted">
          Selected <strong>{selected.title}</strong> · <code>{selected.path}</code>
          {selected.tags.length > 0 ? ` · ${selected.tags.join(', ')}` : ''}
        </p>
      )}

      {fallbackOpen && (
        <ul className="activity brain-fallback" aria-label="Brain notes list">
          {nodes
            .filter((n) => {
              const q = filterQuery.trim().toLowerCase();
              if (q === '') return true;
              return (
                n.title.toLowerCase().includes(q) ||
                n.path.toLowerCase().includes(q) ||
                n.tags.some((t) => t.toLowerCase().includes(q))
              );
            })
            .slice(0, 200)
            .map((n) => (
              <li key={n.id} data-status={highlightedIds.includes(n.id) ? 'ok' : undefined}>
                <button type="button" className="linkish" onClick={() => setSelectedId(n.id)}>
                  <span className="activity-title">{n.title}</span>
                </button>
                <span className="activity-detail">{n.path}</span>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}
