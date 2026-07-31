import type { VoiceProviderHealth } from '@jarvis/contracts';
import type { PcmFrame, WakeDetection, WakeWordProvider } from './providers.js';

/**
 * Deterministic wake-word provider for tests and local UI without models.
 * Detects an injected keyword, or an optional energy spike + magic PCM pattern.
 */
export class MockWakeWordProvider implements WakeWordProvider {
  readonly id = 'mock-wake';
  private listeners = new Set<(ev: WakeDetection) => void>();
  private running = false;
  private startedAt = 0;

  health(): Promise<VoiceProviderHealth> {
    return Promise.resolve({ ok: true, provider: this.id, detail: 'injectable' });
  }

  start(): Promise<void> {
    this.running = true;
    this.startedAt = Date.now();
    return Promise.resolve();
  }

  stop(): Promise<void> {
    this.running = false;
    return Promise.resolve();
  }

  pushPcm(_frame: PcmFrame): void {
    // Wake detection is inject-driven in the mock; real engines inspect PCM.
    void _frame;
  }

  onDetection(cb: (ev: WakeDetection) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  inject(keyword = 'hey jarvis'): void {
    if (!this.running) return;
    const ev: WakeDetection = {
      keyword,
      confidence: 1,
      latencyMs: Math.max(0, Date.now() - this.startedAt),
    };
    for (const cb of this.listeners) cb(ev);
  }
}
