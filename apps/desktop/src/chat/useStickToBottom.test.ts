import { describe, expect, it } from 'vitest';

/** Mirror of near-bottom stick logic (no React Testing Library in desktop). */
function shouldStick(scrollHeight: number, scrollTop: number, clientHeight: number): boolean {
  const dist = scrollHeight - scrollTop - clientHeight;
  return dist <= 96;
}

describe('useStickToBottom near-bottom rule', () => {
  it('sticks when within the threshold of the bottom', () => {
    expect(shouldStick(1000, 900, 100)).toBe(true);
    expect(shouldStick(1000, 904, 100)).toBe(true);
  });

  it('unsticks when the user scrolls up', () => {
    expect(shouldStick(1000, 500, 100)).toBe(false);
  });
});
