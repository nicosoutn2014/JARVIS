import type { DossierFreshness } from '@jarvis/contracts';

/** Default TTL hints by specialist (ms). */
export function defaultTtlHintMs(agentId: string): number {
  switch (agentId) {
    case 'stats':
      return 2 * 3_600_000; // 2h — matches collector cadence
    case 'web':
      return 24 * 3_600_000;
    case 'discovery':
    case 'architecture':
      return 24 * 3_600_000;
    case 'spec':
    case 'coding':
    case 'documentation':
      return 7 * 24 * 3_600_000;
    default:
      return 12 * 3_600_000;
  }
}

export function classifyFreshness(ageMs: number, ttlHintMs: number): DossierFreshness {
  if (ageMs <= ttlHintMs) return 'fresh';
  if (ageMs <= ttlHintMs * 2) return 'aging';
  return 'stale';
}
