import { describe, expect, it } from 'vitest';
import { shouldRotate } from './useIdleRotation.js';

/**
 * Only the decision is unit-tested; the timer that delays resuming is thin glue
 * over it, and the behaviour it produces is verified by driving the real UI
 * (see docs/architecture/brain-graph-fase5.md).
 */
describe('shouldRotate', () => {
  const base = { hovering: false, gesturing: false, reducedMotion: false };

  it('rotates when nobody is touching the graph', () => {
    expect(shouldRotate(base)).toBe(true);
  });

  it('holds still while the cursor is over the graph', () => {
    expect(shouldRotate({ ...base, hovering: true })).toBe(false);
  });

  // A drag can travel outside the canvas, so the gesture pins the pause on its own.
  it('holds still during a drag even with the cursor outside', () => {
    expect(shouldRotate({ ...base, gesturing: true })).toBe(false);
  });

  it('never rotates under prefers-reduced-motion', () => {
    expect(shouldRotate({ ...base, reducedMotion: true })).toBe(false);
    expect(shouldRotate({ hovering: true, gesturing: true, reducedMotion: true })).toBe(false);
  });

  it('holds still during retrieve focus (forcePause)', () => {
    expect(shouldRotate({ ...base, forcePause: true })).toBe(false);
  });
});
