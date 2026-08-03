import { useEffect, useRef, type JSX } from 'react';
import { createNoise3D } from 'simplex-noise';

export interface SpeakingHaloProps {
  /** When false, the canvas is hidden and the rAF loop stops. */
  active: boolean;
  /** 0..1 TTS output level (smoothed). Optional — idle motion still runs. */
  getLevel?: () => number;
  /** Logical CSS size; defaults to filling the orb via CSS. */
  size?: number;
  className?: string;
}

const LAYERS = [
  { freq: 3, amp: 10, speed: 0.55, hue: 'cyan' as const, width: 1.1, alpha: 0.55 },
  { freq: 5, amp: 14, speed: 0.8, hue: 'cyan' as const, width: 1.2, alpha: 0.45 },
  { freq: 7, amp: 11, speed: 1.1, hue: 'magenta' as const, width: 1.0, alpha: 0.5 },
  { freq: 4, amp: 16, speed: 0.65, hue: 'magenta' as const, width: 1.15, alpha: 0.4 },
  { freq: 9, amp: 9, speed: 1.35, hue: 'cyan' as const, width: 0.9, alpha: 0.35 },
  { freq: 6, amp: 13, speed: 0.95, hue: 'magenta' as const, width: 1.05, alpha: 0.42 },
  { freq: 11, amp: 8, speed: 1.6, hue: 'cyan' as const, width: 0.85, alpha: 0.3 },
  { freq: 8, amp: 12, speed: 1.2, hue: 'magenta' as const, width: 0.95, alpha: 0.38 },
];

const CYAN = { r: 126, g: 231, b: 255 };
const MAGENTA = { r: 185, g: 140, b: 255 };

/**
 * Circular multi-sine halo around the Jarvis orb while speaking.
 * Driven by simplex-noise for organic motion + optional PCM level.
 */
export function SpeakingHalo(props: SpeakingHaloProps): JSX.Element | null {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const getLevelRef = useRef(props.getLevel);
  getLevelRef.current = props.getLevel;

  useEffect(() => {
    if (!props.active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const noise3D = createNoise3D();
    let raf = 0;
    let running = true;
    let smoothLevel = 0.35;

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

    const draw = (now: number): void => {
      if (!running) return;
      const cssSize = resize();
      const dpr = canvas.width / cssSize;
      const t = now * 0.001;
      const raw = getLevelRef.current?.() ?? 0.45;
      smoothLevel += (Math.max(0.18, Math.min(1, raw)) - smoothLevel) * 0.12;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssSize, cssSize);
      ctx.globalCompositeOperation = 'lighter';

      const cx = cssSize / 2;
      const cy = cssSize / 2;
      // Sit just outside the orb-core (~63%) so waves wrap the sphere.
      const baseR = cssSize * 0.36;
      const points = 180;
      const levelBoost = 0.55 + smoothLevel * 1.35;

      for (let li = 0; li < LAYERS.length; li += 1) {
        const layer = LAYERS[li]!;
        const color = layer.hue === 'cyan' ? CYAN : MAGENTA;
        ctx.beginPath();
        for (let i = 0; i <= points; i += 1) {
          const u = i / points;
          const theta = u * Math.PI * 2;
          const n =
            noise3D(
              Math.cos(theta) * 0.9 + li * 0.17,
              Math.sin(theta) * 0.9 - li * 0.11,
              t * layer.speed * 0.35,
            ) * 0.5 +
            0.5;
          const wave =
            Math.sin(theta * layer.freq + t * layer.speed * 2.2 + li) * layer.amp * levelBoost;
          const wave2 =
            Math.sin(theta * (layer.freq + 3) - t * layer.speed * 1.4) *
            layer.amp *
            0.45 *
            levelBoost;
          const r = baseR + wave + wave2 + (n - 0.5) * 18 * levelBoost;
          const x = cx + Math.cos(theta) * r;
          const y = cy + Math.sin(theta) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = `rgba(${String(color.r)}, ${String(color.g)}, ${String(color.b)}, ${String(layer.alpha * (0.65 + smoothLevel * 0.45))})`;
        ctx.lineWidth = layer.width * (0.9 + smoothLevel * 0.5);
        ctx.shadowBlur = 10 + smoothLevel * 14;
        ctx.shadowColor = `rgba(${String(color.r)}, ${String(color.g)}, ${String(color.b)}, 0.55)`;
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
