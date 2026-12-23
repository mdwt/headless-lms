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
  { id: "storage", label: "Storage", fill: "bg-[#17c47c] dark:bg-[#0fae6c]" },
  { id: "encoding", label: "Encoding", fill: "bg-[#ff6a4d] dark:bg-[#f0603f]" },
  { id: "delivery", label: "Delivery", fill: "bg-[#6a4bff] dark:bg-[#7d63ff]" },
  { id: "requests", label: "Requests", fill: "bg-[#f2a600] dark:bg-[#d28e05]" },
  { id: "plan", label: "Plan fee", fill: "bg-chart-5" },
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
