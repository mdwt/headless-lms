import { chargesOf } from "./drawn-parts";
import type { BackendEstimate } from "./model";

export interface CostScale {
  ticks: number[];
  end: number;
  cut: boolean;
  position: (amount: number) => number;
}

const SMALLEST_AXIS = 5;
const MOST_TICKS = 5;
const CHEAPEST_TIMES = 8;
const FITS_WITHIN = 1.25;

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
    end,
    cut: false,
    position: (amount) => Math.round((Math.min(end, Math.max(0, amount)) / end) * 10_000) / 100,
  };
}

function endOnTick(amount: number): number {
  const step = tickStep(amount);
  const end = Math.ceil(amount / step) * step;
  return end === amount ? end : endOnTick(end);
}

export function resultsScale(rows: BackendEstimate[]): CostScale {
  const priced = rows.filter((row) => row.total !== null);
  const largest = Math.max(0, ...priced.map(chargesOf));
  const adaptive = priced
    .flatMap((row) => (row.group === "adaptive" && row.total ? [row.total] : []))
    .sort((a, b) => a - b);
  if (adaptive.length === 0) {
    return costScale(largest);
  }
  const mostHosts = adaptive[Math.floor(adaptive.length / 2)];
  const readable = Math.max(adaptive[0] * CHEAPEST_TIMES, mostHosts);
  const step = tickStep(readable);
  const end = endOnTick(
    Math.max(SMALLEST_AXIS, Math.floor(readable / step) * step, Math.ceil(mostHosts / step) * step),
  );
  return largest <= end * FITS_WITHIN ? costScale(largest) : { ...costScale(end), cut: true };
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

export function stopAfter(value: number, stops: readonly number[], steps: number): number {
  const last = stops.length - 1;
  const above = stops.findIndex((stop) => stop > value);
  const index =
    steps > 0
      ? (above === -1 ? last : above) + steps - 1
      : stops.filter((stop) => stop < value).length + steps;
  return stops[Math.min(last, Math.max(0, index))];
}
