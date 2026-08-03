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
});
