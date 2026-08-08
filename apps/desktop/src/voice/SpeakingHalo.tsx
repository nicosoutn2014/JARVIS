import { useEffect, useRef, type JSX } from 'react';

export interface SpeakingHaloProps {
  /** When false, the canvas is hidden and the rAF loop stops. */
  active: boolean;
  /** 0..1 TTS output level (smoothed) from the live PCM analyser. */
  getLevel?: () => number;
  /**
   * Fill `out` with live frequency magnitudes 0..1 from the PCM analyser.
   * Wave size tracks loudness; silence keeps a calm visible ring.
   */
  getSpectrum?: (out: Float32Array) => number;
  /** Logical CSS size; defaults to filling the orb via CSS. */
  size?: number;
  className?: string;
}

const LAYERS = [
  { band: 0.12, amp: 28, hue: 'cyan' as const, width: 1.3, alpha: 0.7, phase: 0 },
  { band: 0.32, amp: 22, hue: 'magenta' as const, width: 1.15, alpha: 0.55, phase: 0.14 },
  { band: 0.55, amp: 16, hue: 'cyan' as const, width: 1.0, alpha: 0.45, phase: 0.28 },
  { band: 0.78, amp: 12, hue: 'magenta' as const, width: 0.9, alpha: 0.38, phase: 0.42 },
];

const CYAN = { r: 126, g: 231, b: 255 };
const MAGENTA = { r: 185, g: 140, b: 255 };
const SPECTRUM_BINS = 64;
/** Below this, treat as pause — calm ring, almost no deformation. */
const SILENCE = 0.035;

/**
 * Speaking halo: always visible during a Jarvis speaking turn.
 * - Pause / quiet → calm ring (still / tiny breath).
 * - Louder speech → larger wave amplitude; softer → smaller waves.
 */
export function SpeakingHalo(props: SpeakingHaloProps): JSX.Element | null {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const getLevelRef = useRef(props.getLevel);
  const getSpectrumRef = useRef(props.getSpectrum);
  getLevelRef.current = props.getLevel;
  getSpectrumRef.current = props.getSpectrum;

  useEffect(() => {
    if (!props.active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const spectrum = new Float32Array(SPECTRUM_BINS);
    const ring = new Float32Array(SPECTRUM_BINS);
    let raf = 0;
    let running = true;
    let smoothLevel = 0;
    let t0 = performance.now();

    const resize = (): number => {
      const cssSize = props.size ?? Math.min(canvas.clientWidth || 720, canvas.clientHeight || 720);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const px = Math.max(1, Math.floor(cssSize * dpr));
      if (canvas.width !== px || canvas.height !== px) {
        canvas.width = px;
        canvas.height = px;
      }
      return cssSize;
    };

    const sampleAt = (u: number): number => {
      const x = ((u % 1) + 1) % 1;
      const f = x * (SPECTRUM_BINS - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(SPECTRUM_BINS - 1, i0 + 1);
      const t = f - i0;
      return (ring[i0] ?? 0) * (1 - t) + (ring[i1] ?? 0) * t;
    };

    const draw = (now: number): void => {
      if (!running) return;
      const cssSize = resize();
      const dpr = canvas.width / cssSize;
      const t = (now - t0) * 0.001;

      const rawLevel = getLevelRef.current?.() ?? 0;
      // Follow loudness: quick up, fairly quick down so pauses settle.
      const lk = rawLevel > smoothLevel ? 0.65 : 0.4;
      smoothLevel += (rawLevel - smoothLevel) * lk;

      const n = getSpectrumRef.current?.(spectrum) ?? 0;
      const speaking = smoothLevel >= SILENCE;
      if (n > 0 && speaking) {
        for (let i = 0; i < SPECTRUM_BINS; i += 1) {
          const v = spectrum[i] ?? 0;
          const prev = ring[i] ?? 0;
          const k = v > prev ? 0.7 : 0.45;
          ring[i] = prev + (v - prev) * k;
        }
      } else {
        for (let i = 0; i < SPECTRUM_BINS; i += 1) {
          ring[i] = (ring[i] ?? 0) * 0.6;
          if ((ring[i] ?? 0) < 0.008) ring[i] = 0;
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssSize, cssSize);
      ctx.globalCompositeOperation = 'lighter';

      const cx = cssSize / 2;
      const cy = cssSize / 2;
      const baseR = cssSize * 0.36;
      const points = 160;
      // 0 = pause (calm ring); 1 = loud — scales wave size.
      const loudness = Math.max(0, Math.min(1, smoothLevel));
      const waveScale = speaking ? 0.25 + loudness * 1.35 : 0;
      // Tiny idle breath only while paused so the ring feels alive but still.
      const idleBreath = speaking ? 0 : 0.8 + Math.sin(t * 1.2) * 0.8;

      for (let li = 0; li < LAYERS.length; li += 1) {
        const layer = LAYERS[li]!;
        const color = layer.hue === 'cyan' ? CYAN : MAGENTA;
        ctx.beginPath();
        for (let i = 0; i <= points; i += 1) {
          const u = i / points;
          const theta = u * Math.PI * 2;
          const amp = sampleAt(u + layer.phase);
          // Loudness scales the spectrum bumps; pause → nearly flat circle.
          const drive = speaking ? amp * waveScale : idleBreath * 0.04;
          const r = baseR + drive * layer.amp * (0.55 + layer.band);
          const x = cx + Math.cos(theta) * r;
          const y = cy + Math.sin(theta) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        const a = speaking
          ? layer.alpha * (0.45 + loudness * 0.55)
          : layer.alpha * 0.35;
        ctx.strokeStyle = `rgba(${String(color.r)}, ${String(color.g)}, ${String(color.b)}, ${String(a)})`;
        ctx.lineWidth = layer.width * (speaking ? 0.75 + loudness * 0.85 : 0.85);
        ctx.shadowBlur = speaking ? 6 + loudness * 16 : 8;
        ctx.shadowColor = `rgba(${String(color.r)}, ${String(color.g)}, ${String(color.b)}, ${String(speaking ? 0.35 + loudness * 0.4 : 0.28)})`;
        ctx.stroke();
      }

      ctx.shadowBlur = 0;
      ctx.globalCompositeOperation = 'source-over';
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
    };
  }, [props.active, props.size]);

  if (!props.active) return null;

  return (
    <canvas
      ref={canvasRef}
      className={props.className ?? 'speaking-halo'}
      aria-hidden
    />
  );
}
