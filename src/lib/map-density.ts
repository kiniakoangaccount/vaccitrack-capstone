export type DensityRange = {
  min: number;
  max: number;
  color: string;
};

export function buildDensityRanges(counts: number[], colors: readonly string[]): DensityRange[] {
  const uniqueCounts = Array.from(new Set(counts.filter((count) => Number.isFinite(count) && count > 0))).sort((a, b) => a - b);
  const rangeCount = Math.min(uniqueCounts.length, colors.length);

  return Array.from({ length: rangeCount }, (_, index) => {
    const start = Math.floor((index * uniqueCounts.length) / rangeCount);
    const end = Math.floor(((index + 1) * uniqueCounts.length) / rangeCount) - 1;
    const min = uniqueCounts[start];
    const max = uniqueCounts[end];
    const color = colors[index];
    if (min === undefined || max === undefined || color === undefined) {
      throw new Error("Could not build a density range from the available counts and colors.");
    }
    return { min, max, color };
  });
}
