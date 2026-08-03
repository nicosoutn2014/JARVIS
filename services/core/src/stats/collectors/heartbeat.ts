import type { CollectorContext, CollectorResult } from './types.js';

/** Always-on collector so the pipeline works before SaaS keys are configured. */
export async function collectHeartbeat(ctx: CollectorContext): Promise<CollectorResult> {
  void ctx;
  const now = Date.now();
  return {
    source: 'heartbeat',
    ok: true,
    metrics: [
      {
        key: 'stats.heartbeat',
        label: 'Collector heartbeat',
        valueNum: now,
        unit: 'ms',
        window: 'point',
        source: 'heartbeat',
      },
    ],
    insights: [],
  };
}
