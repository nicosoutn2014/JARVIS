import { describe, expect, it } from 'vitest';
import { bucketByMonth, parseLabeledChart } from './chart-series.js';

describe('bucketByMonth', () => {
  it('keeps last value per month and caps at 12', () => {
    const points = [];
    for (let m = 1; m <= 14; m += 1) {
      const month = ((m - 1) % 12) + 1;
      const year = m <= 12 ? 2025 : 2026;
      points.push({
        at: `${String(year)}-${String(month).padStart(2, '0')}-15T12:00:00.000Z`,
        value: m * 100,
      });
      points.push({
        at: `${String(year)}-${String(month).padStart(2, '0')}-28T12:00:00.000Z`,
        value: m * 100 + 1,
      });
    }
    const series = bucketByMonth(points, 12);
    expect(series).toBeDefined();
    expect(series!.labels).toHaveLength(12);
    expect(series!.values).toHaveLength(12);
    expect(series!.values.at(-1)).toBe(1401);
    expect(series!.labels.every((l) => /^([1-9]|1[0-2])$/.test(l))).toBe(true);
  });

  it('returns undefined with fewer than 2 months', () => {
    expect(
      bucketByMonth([{ at: '2026-01-01T00:00:00.000Z', value: 10 }], 12),
    ).toBeUndefined();
  });
});

describe('parseLabeledChart', () => {
  it('accepts aligned labels/values', () => {
    expect(
      parseLabeledChart({
        labels: ['L', 'M', 'X', 'J', 'V', 'S', 'D'],
        values: [1, 2, 0, 0, 3, 1, 0],
      }),
    ).toEqual({
      labels: ['L', 'M', 'X', 'J', 'V', 'S', 'D'],
      values: [1, 2, 0, 0, 3, 1, 0],
    });
  });

  it('rejects mismatched lengths', () => {
    expect(parseLabeledChart({ labels: ['L', 'M'], values: [1] })).toBeUndefined();
  });
});
