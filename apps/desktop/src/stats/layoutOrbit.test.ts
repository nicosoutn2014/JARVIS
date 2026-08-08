import { describe, expect, it } from 'vitest';
import { isInRosterZoneForTest, layoutOrbit } from './layoutOrbit.js';

describe('layoutOrbit', () => {
  it('places 2 cards inside stage padding and outside roster zone', () => {
    const pts = layoutOrbit(2, 900, 700);
    expect(pts).toHaveLength(2);
    for (const p of pts) {
      expect(p.x).toBeGreaterThanOrEqual(10);
      expect(p.x).toBeLessThanOrEqual(90);
      expect(p.y).toBeGreaterThanOrEqual(10);
      expect(p.y).toBeLessThanOrEqual(90);
      expect(isInRosterZoneForTest(p.x, p.y)).toBe(false);
    }
  });

  it('places 5 cards without entering roster zone', () => {
    const pts = layoutOrbit(5, 1000, 800);
    expect(pts).toHaveLength(5);
    for (const p of pts) {
      expect(isInRosterZoneForTest(p.x, p.y)).toBe(false);
    }
  });

  it('shares one ellipse across HUD families via offset/total', () => {
    const stats = layoutOrbit(3, 1000, 800, { offset: 0, total: 4 });
    const results = layoutOrbit(1, 1000, 800, { offset: 3, total: 4 });
    expect(stats).toHaveLength(3);
    expect(results).toHaveLength(1);
    // First result chip must not sit on the first stats card.
    expect(results[0]).not.toEqual(stats[0]);
    const all = [...stats, ...results];
    const keys = all.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`);
    expect(new Set(keys).size).toBe(4);
  });
});
