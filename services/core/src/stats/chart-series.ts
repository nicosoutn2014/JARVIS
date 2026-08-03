export type TimedPoint = { at: string; value: number };

export type LabeledSeries = {
  labels: string[];
  values: number[];
};

/**
 * Bucket timed points by calendar month (UTC date of `at`).
 * Keeps the last value in each month. Drops months before the first sample.
 * Caps at `maxMonths` most recent months that have data (or contiguous from first).
 * Labels are month numbers (`1`…`12`).
 */
export function bucketByMonth(
  points: TimedPoint[],
  maxMonths = 12,
): LabeledSeries | undefined {
  if (points.length === 0) return undefined;

  const byMonth = new Map<string, number>();
  for (const p of points) {
    const ms = Date.parse(p.at);
    if (!Number.isFinite(ms)) continue;
    const d = new Date(ms);
    const key = `${String(d.getUTCFullYear())}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    byMonth.set(key, p.value);
  }
  if (byMonth.size === 0) return undefined;

  const keys = [...byMonth.keys()].sort();
  const sliced = keys.slice(Math.max(0, keys.length - maxMonths));
  if (sliced.length < 2) return undefined;

  return {
    labels: sliced.map((k) => String(Number(k.slice(5, 7)))),
    values: sliced.map((k) => byMonth.get(k) ?? 0),
  };
}

export function parseLabeledChart(valueJson: unknown): LabeledSeries | undefined {
  if (!valueJson || typeof valueJson !== 'object') return undefined;
  const obj = valueJson as { labels?: unknown; values?: unknown };
  if (!Array.isArray(obj.labels) || !Array.isArray(obj.values)) return undefined;
  if (obj.labels.length !== obj.values.length) return undefined;
  if (obj.labels.length < 2 || obj.labels.length > 16) return undefined;
  const labels: string[] = [];
  const values: number[] = [];
  for (let i = 0; i < obj.labels.length; i += 1) {
    const lab = obj.labels[i];
    const val = obj.values[i];
    if (typeof lab !== 'string' || lab.length === 0 || lab.length > 8) return undefined;
    if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
    labels.push(lab);
    values.push(val);
  }
  return { labels, values };
}
