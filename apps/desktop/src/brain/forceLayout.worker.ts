export interface LayoutNode {
  id: string;
  degree: number;
}

export interface LayoutEdge {
  source: string;
  target: string;
}

export interface LayoutRequest {
  type: 'layout';
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  iterations?: number;
  seed?: number;
}

export interface LayoutResponse {
  type: 'layout';
  positions: Record<string, [number, number, number]>;
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Lightweight 3D force layout for the brain graph. Runs in a worker so the UI
 * thread stays free. Not a general graph library — tuned for note counts in the
 * low thousands with a fixed iteration budget.
 */
export function computeForceLayout(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  options: { iterations?: number; seed?: number } = {},
): Record<string, [number, number, number]> {
  const iterations = options.iterations ?? Math.min(220, 80 + nodes.length);
  const rand = mulberry32(options.seed ?? 1);
  const pos = new Map<string, [number, number, number]>();
  const vel = new Map<string, [number, number, number]>();

  for (const n of nodes) {
    const r = 8 + Math.sqrt(Math.max(1, n.degree));
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    pos.set(n.id, [
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.sin(phi) * Math.sin(theta),
      r * Math.cos(phi),
    ]);
    vel.set(n.id, [0, 0, 0]);
  }

  const ids = nodes.map((n) => n.id);
  const adj = edges.filter((e) => pos.has(e.source) && pos.has(e.target));

  for (let iter = 0; iter < iterations; iter++) {
    const cooling = 1 - iter / iterations;
    const repulsion = 18 * cooling;
    const spring = 0.045;
    const rest = 3.2;
    const center = 0.012;

    // Pairwise repulsion (cap pairs for large graphs).
    const step = ids.length > 400 ? 3 : ids.length > 150 ? 2 : 1;
    for (let i = 0; i < ids.length; i += step) {
      const a = ids[i]!;
      const pa = pos.get(a)!;
      const va = vel.get(a)!;
      for (let j = i + 1; j < ids.length; j += step) {
        const b = ids[j]!;
        const pb = pos.get(b)!;
        const vb = vel.get(b)!;
        let dx = pa[0] - pb[0];
        let dy = pa[1] - pb[1];
        let dz = pa[2] - pb[2];
        const dist2 = dx * dx + dy * dy + dz * dz + 0.01;
        const inv = repulsion / dist2;
        const dist = Math.sqrt(dist2);
        dx = (dx / dist) * inv;
        dy = (dy / dist) * inv;
        dz = (dz / dist) * inv;
        va[0] += dx;
        va[1] += dy;
        va[2] += dz;
        vb[0] -= dx;
        vb[1] -= dy;
        vb[2] -= dz;
      }
    }

    for (const e of adj) {
      const pa = pos.get(e.source)!;
      const pb = pos.get(e.target)!;
      const va = vel.get(e.source)!;
      const vb = vel.get(e.target)!;
      const dx = pb[0] - pa[0];
      const dy = pb[1] - pa[1];
      const dz = pb[2] - pa[2];
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) + 0.001;
      const f = (dist - rest) * spring;
      const fx = (dx / dist) * f;
      const fy = (dy / dist) * f;
      const fz = (dz / dist) * f;
      va[0] += fx;
      va[1] += fy;
      va[2] += fz;
      vb[0] -= fx;
      vb[1] -= fy;
      vb[2] -= fz;
    }

    for (const id of ids) {
      const p = pos.get(id)!;
      const v = vel.get(id)!;
      v[0] -= p[0] * center;
      v[1] -= p[1] * center;
      v[2] -= p[2] * center;
      v[0] *= 0.82;
      v[1] *= 0.82;
      v[2] *= 0.82;
      p[0] += v[0];
      p[1] += v[1];
      p[2] += v[2];
    }
  }

  const out: Record<string, [number, number, number]> = {};
  for (const [id, p] of pos) out[id] = p;
  return out;
}

self.onmessage = (ev: MessageEvent<LayoutRequest>) => {
  if (ev.data.type !== 'layout') return;
  const positions = computeForceLayout(ev.data.nodes, ev.data.edges, {
    ...(ev.data.iterations !== undefined ? { iterations: ev.data.iterations } : {}),
    ...(ev.data.seed !== undefined ? { seed: ev.data.seed } : {}),
  });
  const response: LayoutResponse = { type: 'layout', positions };
  self.postMessage(response);
};
