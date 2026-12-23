import type { BackendEstimate } from "./model";

export type PartId = keyof BackendEstimate["breakdown"];

const SMALLEST_DRAWN_SHARE = 0.005;

export function chargesOf({ breakdown }: BackendEstimate): number {
  return Object.values(breakdown).reduce((sum, amount) => sum + Math.max(0, amount), 0);
}

export function drawnParts(row: BackendEstimate): PartId[] {
  if (!row.total) {
    return [];
  }
  const smallest = chargesOf(row) * SMALLEST_DRAWN_SHARE;
  return (Object.keys(row.breakdown) as PartId[]).filter(
    (id) => row.breakdown[id] > 0 && row.breakdown[id] >= smallest,
  );
}
