export type QualityTier = 'high' | 'medium' | 'low';

export interface QualitySettings {
  tier: QualityTier;
  nodeGeometry: 'sphere' | 'point';
  showLabels: boolean;
  maxVisibleLabels: number;
  dpr: number;
  edgeOpacity: number;
  reducedMotion: boolean;
}

export function resolveQuality(nodeCount: number, width: number): QualitySettings {
  const reducedMotion =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const narrow = width < 720;
  let tier: QualityTier = 'high';
  if (nodeCount > 300 || narrow) tier = 'low';
  else if (nodeCount > 100) tier = 'medium';

  return {
    tier,
    nodeGeometry: tier === 'low' ? 'point' : 'sphere',
    showLabels: tier !== 'low',
    maxVisibleLabels: tier === 'high' ? 24 : tier === 'medium' ? 12 : 0,
    dpr: tier === 'high' ? Math.min(2, window.devicePixelRatio || 1) : 1,
    edgeOpacity: tier === 'low' ? 0.25 : 0.4,
    reducedMotion,
  };
}

export function layoutCacheKey(
  projectId: string,
  brainPath: string,
  nodeIds: string[],
  edgeCount: number,
): string {
  const sample = nodeIds.slice(0, 40).join('|');
  return `jarvis-brain-layout:v1:${projectId}:${brainPath}:${String(nodeIds.length)}:${String(edgeCount)}:${sample}`;
}
