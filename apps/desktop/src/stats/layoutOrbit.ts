export type OrbitPoint = { x: number; y: number };

/** Top-left stage band reserved for the agent roster (percent of stage). */
const ROSTER_MAX_X = 28;
const ROSTER_MAX_Y = 40;

/** Edge padding so cards stay inside the stage (percent). */
const PAD = 10;

function inRosterZone(x: number, y: number): boolean {
  return x < ROSTER_MAX_X && y < ROSTER_MAX_Y;
}

function clampPad(v: number): number {
  return Math.min(100 - PAD, Math.max(PAD, v));
}

/**
 * Place N HUD cards on an ellipse around the stage center (orb).
 * Angles: 0° = top, clockwise. Starts upper-right and fans out.
 * Skips the top-left roster zone by rotating candidates.
 */
export function layoutOrbit(n: number, stageW: number, stageH: number): OrbitPoint[] {
  if (n <= 0) return [];
  const cx = 50;
  const cy = 50;
  // ~55% of the shorter side, expressed as % of each axis via elliptical radii.
  const minSide = Math.min(Math.max(stageW, 1), Math.max(stageH, 1));
  const rPx = 0.55 * minSide;
  const rx = Math.min(38, (rPx / Math.max(stageW, 1)) * 100);
  const ry = Math.min(40, (rPx / Math.max(stageH, 1)) * 100);

  // Prefer upper-right first; leave a gap on the NW roster side.
  const startDeg = 28;
  const spanDeg = 300; // leave ~60° gap over roster (roughly 300–360 / 0–28)
  const step = n === 1 ? 0 : spanDeg / n;

  const points: OrbitPoint[] = [];
  for (let i = 0; i < n; i += 1) {
    let placed: OrbitPoint | undefined;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const deg = startDeg + i * step + attempt * 18;
      const rad = (deg * Math.PI) / 180;
      const x = clampPad(cx + rx * Math.sin(rad));
      const y = clampPad(cy - ry * Math.cos(rad));
      if (!inRosterZone(x, y)) {
        placed = { x, y };
        break;
      }
    }
    points.push(placed ?? { x: clampPad(cx + rx), y: clampPad(cy) });
  }
  return points;
}

export function isInRosterZoneForTest(x: number, y: number): boolean {
  return inRosterZone(x, y);
}
