export type QualityTier = 'high' | 'medium' | 'low';

export interface QualitySettings {
  tier: QualityTier;
  showLabels: boolean;
  maxVisibleLabels: number;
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
    showLabels: tier !== 'low',
    maxVisibleLabels: tier === 'high' ? 24 : tier === 'medium' ? 12 : 0,
    edgeOpacity: tier === 'low' ? 0.18 : 0.32,
    reducedMotion,
  };
}
