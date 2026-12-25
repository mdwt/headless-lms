import type { PartId } from "./drawn-parts";
import { formatMoney, formatTicks } from "./format";
import type { BillingOffer } from "./headline";
import type { BackendEstimate, BackendId, PricingInputs } from "./model";
import {
  BUNNY,
  CLOUDFLARE_STREAM,
  CLOUDFRONT,
  MEDIACONVERT,
  MUX,
  R2,
  S3,
  type Source,
} from "./prices";
import type { CostScale } from "./scale";

type Billing = PricingInputs["cloudFrontBilling"];

const PART_LABELS: Record<PartId, string> = {
  storage: "Storage",
  encoding: "Encoding",
  delivery: "Delivery",
  requests: "Requests",
  plan: "Plan fee",
};

const ACCOUNT_MINIMUM = "Account minimum";

export const COVERED_LABEL = "Covered by the plan, after its fee";

export const BILLING_ACTIONS: Record<Billing, string> = {
  "flat-rate": "Use flat-rate billing",
  "pay-as-you-go": "Use pay-as-you-go billing",
};

export function partLabel(row: BackendEstimate, id: PartId): string {
  const toppedUp = id === "plan" && (row.id === "bunny-standard" || row.id === "bunny-volume");
  return toppedUp ? ACCOUNT_MINIMUM : PART_LABELS[id];
}

export function legendLabel(id: PartId, rows: BackendEstimate[]): string {
  const [first, ...rest] = new Set(rows.map((row) => partLabel(row, id)));
  return [first ?? PART_LABELS[id], ...rest.map((label) => label.toLowerCase())].join(" or ");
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

export function offerNote({ billing, plan, total }: BillingOffer): {
  shown: string;
  spoken: string;
} {
  const amount = formatMoney(total);
  return billing === "flat-rate"
    ? {
        shown: `Flat rate: ${amount}`,
        spoken: `It would be ${amount} a month on CloudFront's flat-rate ${plan} plan.`,
      }
    : {
        shown: `Pay as you go: ${amount}`,
        spoken: `It would be ${amount} a month on CloudFront pay as you go.`,
      };
}

export function offerSentence(
  { billing, plan, total }: BillingOffer,
  current: number | null,
): string {
  const amount = `${formatMoney(total)} in all.`;
  if (billing === "flat-rate") {
    return `CloudFront's flat-rate ${plan} plan covers this traffic, for ${amount}`;
  }
  return current === null
    ? `CloudFront pay as you go has a published price for this traffic, ${amount}`
    : `CloudFront pay as you go costs less for this traffic, ${amount}`;
}

export function barsCaption(
  { end, cut }: Pick<CostScale, "end" | "cut">,
  covered: boolean,
): string {
  return [
    "All bars start at $0 and share one scale, in US dollars a month.",
    cut &&
      `The scale stops at ${formatTicks([end])[0]} so the cheaper hosts stay readable. A bar with a slash runs past it.`,
    covered && "The solid part of a bar is its total. The hatched part is usage the plan covers.",
    "Open a row to see its arithmetic.",
  ]
    .filter(Boolean)
    .join(" ");
}

const CLOUDFRONT_PAGES: Record<Billing, Source> = {
  "pay-as-you-go": CLOUDFRONT.sources.payAsYouGoPricing,
  "flat-rate": CLOUDFRONT.sources.flatRatePricing,
};

export function pricingPages(id: BackendId, billing: Billing): Source[] {
  const cloudFront = CLOUDFRONT_PAGES[billing];
  const pages: Record<BackendId, Source[]> = {
    "s3-cloudfront": [S3.sources.pricing, cloudFront],
    r2: [R2.sources.pricing],
    cloudflare: [CLOUDFLARE_STREAM.sources.pricing],
    "mux-basic": [MUX.sources.pricing],
    "mux-plus": [MUX.sources.pricing],
    "bunny-standard": [BUNNY.sources.pricing],
    "bunny-volume": [BUNNY.sources.pricing],
    mediaconvert: [MEDIACONVERT.sources.pricing, S3.sources.pricing, cloudFront],
  };
  return pages[id];
}
