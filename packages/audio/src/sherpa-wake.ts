import type { VoiceProviderHealth } from '@jarvis/contracts';
import type { PcmFrame, WakeDetection, WakeWordProvider } from './providers.js';

export interface SherpaOnnxWakeOptions {
  /** Directory with sherpa-onnx KWS model files. */
  modelDir?: string;
}

/**
 * Adapter placeholder for sherpa-onnx keyword spotting ("Hey Jarvis").
 *
 * Real ONNX bindings are optional and platform-specific; until models are
 * installed this provider reports unhealthy and the pipeline uses MockWakeWord
 * (inject / UI button). The interface stays swappable so a native addon can
 * drop in without changing the session.
 */
export class SherpaOnnxWakeWordProvider implements WakeWordProvider {
  readonly id = 'sherpa-onnx-kws';
  private readonly modelDir: string;
  private listeners = new Set<(ev: WakeDetection) => void>();
  private running = false;

  constructor(options: SherpaOnnxWakeOptions = {}) {
    this.modelDir =
      options.modelDir ??
      process.env['JARVIS_WAKE_MODEL_DIR'] ??
      process.env['JARVIS_VOICE_MODELS'] ??
      '';
  }

  health(): Promise<VoiceProviderHealth> {
    if (this.modelDir.trim() === '') {
      return Promise.resolve({
        ok: false,
        provider: this.id,
        detail: 'JARVIS_WAKE_MODEL_DIR unset — using mock wake until models are installed',
      });
    }
    // A future native binding would load the model here. For now we refuse to
    // pretend detection works without the runtime.
    return Promise.resolve({
      ok: false,
      provider: this.id,
      detail: `model dir configured (${this.modelDir}) but sherpa-onnx native binding not bundled yet`,
    });
  }

  async start(): Promise<void> {
    const h = await this.health();
    if (!h.ok) throw new Error(h.detail ?? 'sherpa_unavailable');
    this.running = true;
  }

  stop(): Promise<void> {
    this.running = false;
    return Promise.resolve();
  }

  pushPcm(_frame: PcmFrame): void {
    void _frame;
    if (!this.running) return;
  }

  onDetection(cb: (ev: WakeDetection) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }
}
