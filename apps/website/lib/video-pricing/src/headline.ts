import { estimate, type BackendEstimate, type BackendId, type PricingInputs } from "./model";

export interface BillingOffer {
  id: BackendId;
  name: string;
  billing: PricingInputs["cloudFrontBilling"];
  plan: string | null;
  total: number;
}

export type BillingOffers = Partial<Record<BackendId, BillingOffer>>;

export interface Headline {
  names: string[];
  total: number | null;
  cheaperOffer: BillingOffer | null;
}

const CLOUDFRONT_ROWS: BackendId[] = ["s3-cloudfront", "mediaconvert"];

export function billingOffers(inputs: PricingInputs, rows: BackendEstimate[]): BillingOffers {
  const billing = inputs.cloudFrontBilling === "flat-rate" ? "pay-as-you-go" : "flat-rate";
  const offers: BillingOffers = {};
  for (const { id, name, plan, total } of estimate({ ...inputs, cloudFrontBilling: billing })) {
    const now = rows.find((row) => row.id === id);
    if (
      now &&
      CLOUDFRONT_ROWS.includes(id) &&
      total !== null &&
      (now.total === null || total < now.total)
    ) {
      offers[id] = { id, name, billing, plan, total };
    }
  }
  return offers;
}

export function headlineOf(rows: BackendEstimate[], offers: BillingOffers): Headline {
  const totals = rows.flatMap((row) => (row.total === null ? [] : [row.total]));
  const total = totals.length > 0 ? Math.min(...totals) : null;
  const best = rows
    .flatMap((row) => offers[row.id] ?? [])
    .reduce<BillingOffer | null>(
      (lowest, offer) => (lowest === null || offer.total < lowest.total ? offer : lowest),
      null,
    );
  return {
    names: rows.filter((row) => row.total !== null && row.total === total).map((row) => row.name),
    total,
    cheaperOffer: best && (total === null || best.total < total) ? best : null,
  };
}
