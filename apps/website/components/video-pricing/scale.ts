export interface CostScale {
  ticks: number[];
  position: (amount: number) => number;
}

export function costScale(largest: number): CostScale {
  const ticks = [1, 10];
  while (ticks[ticks.length - 1] < largest) {
    ticks.push(ticks[ticks.length - 1] * 10);
  }
  const end = Math.log10(1 + ticks[ticks.length - 1]);
  return {
    ticks,
    position: (amount) => Math.round((Math.log10(1 + Math.max(0, amount)) / end) * 10_000) / 100,
  };
}

export function stopAt(value: number, stops: readonly number[]): number {
  const last = stops.length - 1;
  if (value <= stops[0]) {
    return 0;
  }
  if (value >= stops[last]) {
    return last;
  }
  const next = stops.findIndex((stop) => stop >= value);
  const low = stops[next - 1];
  return next - 1 + (value - low) / (stops[next] - low);
}
