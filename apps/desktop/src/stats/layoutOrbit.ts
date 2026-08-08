export type OrbitPoint = { x: number; y: number };

export type LayoutOrbitOptions = {
  /**
   * Slot index of the first item in a shared ellipse (stats + result chips).
   * Default 0. Use so independent HUDs do not both claim slot 0.
   */
  offset?: number;
  /**
   * Total slots on the shared ellipse. Defaults to `offset + count`.
   * Step angle uses this so mixed HUD families share one ring.
   */
  total?: number;
};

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
 * Place `count` HUD cards on an ellipse around the stage center (orb).
 * Angles: 0° = top, clockwise. Starts upper-right and fans out.
 * Skips the top-left roster zone by rotating candidates.
 *
 * Pass `offset` / `total` when multiple HUDs (stats + result chips) share the
 * same ring — otherwise each family starts at slot 0 and overlaps.
 */
export function layoutOrbit(
  count: number,
  stageW: number,
  stageH: number,
  options?: LayoutOrbitOptions,
): OrbitPoint[] {
  if (count <= 0) return [];
  const offset = Math.max(0, options?.offset ?? 0);
  const total = Math.max(count + offset, options?.total ?? count + offset, 1);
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
  const step = total <= 1 ? 0 : spanDeg / total;

  const points: OrbitPoint[] = [];
  for (let i = 0; i < count; i += 1) {
    let placed: OrbitPoint | undefined;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const deg = startDeg + (offset + i) * step + attempt * 18;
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
