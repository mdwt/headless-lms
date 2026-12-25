import type { PartId } from "../../lib/video-pricing/src/drawn-parts";

export const PART_FILLS: Record<PartId, string> = {
  storage: "bg-[#0a9d8f] dark:bg-[#12b3a2]",
  encoding: "bg-[#c2255c] dark:bg-[#d6336c]",
  delivery: "bg-[#6a4bff] dark:bg-[#8f7aff]",
  requests: "bg-[#b58100]",
  plan: "bg-[#2f2f33] dark:bg-[#e5e5e5]",
};

export const PART_ORDER = Object.keys(PART_FILLS) as PartId[];

export const HATCH = "mask-[repeating-linear-gradient(135deg,#000_0_1.5px,transparent_1.5px_4px)]";

export const COVERED_FILL = `bg-muted-foreground ${HATCH}`;
