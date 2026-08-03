import { describe, expect, it } from 'vitest';
import { extractFixIdFromText, formatFixResolvesLine } from './format.js';

describe('autonomy format', () => {
  it('formats FIX resolves lines', () => {
    expect(formatFixResolvesLine('fix-045', 'consumers app crash')).toBe(
      'FIX-045: resolves consumers app crash',
    );
    expect(
      formatFixResolvesLine('FIX-046', 'unhandled exception on sign-in failure'),
    ).toBe('FIX-046: resolves unhandled exception on sign-in failure');
  });

  it('extracts fix ids from specialist summaries', () => {
    expect(extractFixIdFromText('Wrote FIX-045 under specs/features/FIX-045-crash/')).toBe(
      'FIX-045',
    );
  });
});
