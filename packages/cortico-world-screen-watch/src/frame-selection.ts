/** Evenly spaced sample positions for one display's batch. */
export function selectFrameIndices(total: number, requested: number): number[] {
  if (total <= 0) return [];
  const count = Math.min(total, Math.max(1, Math.floor(requested)));
  if (count === 1) return [Math.floor((total - 1) / 2)];
  return Array.from({ length: count }, (_, i) => Math.round(i * (total - 1) / (count - 1)));
}
