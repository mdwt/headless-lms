import type { BackendEstimate, BackendId } from "@/lib/video-pricing/src/model";
import {
  BUNNY,
  CLOUDFLARE_STREAM,
  CLOUDFRONT,
  MEDIACONVERT,
  MUX,
  R2,
  S3,
  type Source,
} from "@/lib/video-pricing/src/prices";

export type PartId = keyof BackendEstimate["breakdown"];

export interface CostPart {
  id: PartId;
  label: string;
  fill: string;
}

export const COST_PARTS: CostPart[] = [
  { id: "storage", label: "Storage", fill: "bg-[#0a9d8f] dark:bg-[#12b3a2]" },
  { id: "encoding", label: "Encoding", fill: "bg-[#c2255c] dark:bg-[#d6336c]" },
  { id: "delivery", label: "Delivery", fill: "bg-[#6a4bff] dark:bg-[#8f7aff]" },
  { id: "requests", label: "Requests", fill: "bg-[#b58100]" },
  { id: "plan", label: "Plan fee", fill: "bg-[#2f2f33] dark:bg-[#e5e5e5]" },
];

export const COVERED_FILL =
  "bg-[repeating-linear-gradient(135deg,var(--subtle)_0_1px,transparent_1px_4px)]";

export function chargesOf({ breakdown }: BackendEstimate): number {
  return Object.values(breakdown).reduce((sum, amount) => sum + Math.max(0, amount), 0);
}

export function planLabel(row: BackendEstimate): string | null {
  if (row.plan === null) {
    return null;
  }
  if (row.id === "s3-cloudfront" || row.id === "mediaconvert") {
    return `CloudFront ${row.plan} plan`;
  }
  return row.plan === "Pay as you go" ? row.plan : `${row.plan} plan`;
}

export function pricingPages(id: BackendId, flatRate: boolean): Source[] {
  const cloudFront = CLOUDFRONT.sources[flatRate ? 1 : 0];
  const pages: Record<BackendId, Source[]> = {
    "s3-cloudfront": [S3.sources[0], cloudFront],
    r2: [R2.sources[0]],
    cloudflare: [CLOUDFLARE_STREAM.sources[0]],
    "mux-basic": [MUX.sources[0]],
    "mux-plus": [MUX.sources[0]],
    "bunny-standard": [BUNNY.sources[0]],
    "bunny-volume": [BUNNY.sources[0]],
    mediaconvert: [MEDIACONVERT.sources[0], S3.sources[0], cloudFront],
  };
  return pages[id];
}
