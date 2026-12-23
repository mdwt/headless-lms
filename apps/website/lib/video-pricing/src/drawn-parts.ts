import type { BackendEstimate } from "./model";

export type PartId = keyof BackendEstimate["breakdown"];

const SMALLEST_DRAWN_SHARE = 0.005;

export function chargesOf({ breakdown }: BackendEstimate): number {
  return Object.values(breakdown).reduce((sum, amount) => sum + Math.max(0, amount), 0);
}

export function coveredOf({ breakdown }: BackendEstimate): number {
  return Math.max(0, -breakdown.plan);
}

export function drawnParts(row: BackendEstimate, length = chargesOf(row)): PartId[] {
  if (row.total === null) {
    return [];
  }
  const smallest = length * SMALLEST_DRAWN_SHARE;
  return (Object.keys(row.breakdown) as PartId[]).filter(
    (id) => row.breakdown[id] > 0 && row.breakdown[id] >= smallest,
  );
}
