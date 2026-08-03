import { describe, expect, it } from 'vitest';
import { circleRadius } from './geometry.js';

describe('circleRadius', () => {
  it('grows with node count so the disk stays readable', () => {
    expect(circleRadius(1)).toBeGreaterThan(80);
    expect(circleRadius(227)).toBeGreaterThan(circleRadius(50));
    expect(circleRadius(227)).toBeLessThan(400);
  });
});
