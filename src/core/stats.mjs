/** Order statistics, stated once so every tool in this kit computes them the same way. */

/** The median: the middle value, or the mean of the two middle values. Null for no values. */
export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** The nearest-rank percentile (p in 0..100): the smallest value with at least p% of values at or below it. */
export function percentile(values, p) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * v.length));
  return v[Math.min(rank, v.length) - 1];
}

/** The item whose `key(item)` is the nearest-rank percentile, so a figure can link to the run it came from. */
export function itemAtPercentile(items, key, p) {
  const sorted = items.filter((i) => Number.isFinite(key(i))).sort((a, b) => key(a) - key(b));
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1];
}

/** The item at the median (the lower middle for an even count), so the median figure links to a real run. */
export function itemAtMedian(items, key) {
  const sorted = items.filter((i) => Number.isFinite(key(i))).sort((a, b) => key(a) - key(b));
  if (sorted.length === 0) return null;
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

export const sum = (values) => values.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
