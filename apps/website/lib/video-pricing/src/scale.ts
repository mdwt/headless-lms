export interface CostScale {
  ticks: number[];
  position: (amount: number) => number;
}

const SMALLEST_AXIS = 5;
const MOST_TICKS = 5;

function tickStep(end: number): number {
  let power = 1;
  for (;;) {
    for (const multiple of [1, 2, 5]) {
      const step = multiple * power;
      if (Math.floor(end / step) <= MOST_TICKS) {
        return step;
      }
    }
    power *= 10;
  }
}

export function costScale(largest: number): CostScale {
  const end = Math.max(largest, SMALLEST_AXIS);
  const step = tickStep(end);
  return {
    ticks: Array.from({ length: Math.floor(end / step) }, (_, index) => (index + 1) * step),
    position: (amount) => Math.round((Math.max(0, amount) / end) * 10_000) / 100,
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
