import { chargesOf, coveredOf, drawnParts, type PartId } from "./drawn-parts";
import type { BackendEstimate } from "./model";
import type { CostScale } from "./scale";

export interface BarSegment {
  id: PartId;
  covered: boolean;
  from: number;
  to: number;
}

export interface Bar {
  segments: BarSegment[];
  length: number;
  cut: boolean;
}

const LESS_THAN_A_CENT = 0.005;

export function barOf(row: BackendEstimate, scale: CostScale): Bar {
  if (row.total === null) {
    return { segments: [], length: 0, cut: false };
  }
  const charges = chargesOf(row);
  const paid = charges - coveredOf(row);
  const length = Math.min(charges, scale.end);
  const drawn = drawnParts(row, length);
  const segments: BarSegment[] = [];
  let from = 0;
  for (const id of Object.keys(row.breakdown) as PartId[]) {
    const to = from + Math.max(0, row.breakdown[id]);
    if (drawn.includes(id)) {
      segments.push(
        { id, covered: false, from, to: Math.min(to, paid, scale.end) },
        { id, covered: true, from: Math.max(from, paid), to: Math.min(to, scale.end) },
      );
    }
    from = to;
  }
  return {
    segments: segments.filter((segment) => segment.to - segment.from > LESS_THAN_A_CENT),
    length,
    cut: charges > scale.end,
  };
}
