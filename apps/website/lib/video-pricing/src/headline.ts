import { estimate, type BackendEstimate, type BackendId, type PricingInputs } from "./model";

export interface FlatRateOffer {
  id: BackendId;
  name: string;
  plan: string;
  total: number;
}

export type FlatRateOffers = Partial<Record<BackendId, FlatRateOffer>>;

export interface Headline {
  names: string[];
  total: number | null;
  cheaperOnPlan: FlatRateOffer | null;
}

const CLOUDFRONT_ROWS: BackendId[] = ["s3-cloudfront", "mediaconvert"];

export function flatRateOffers(inputs: PricingInputs, rows: BackendEstimate[]): FlatRateOffers {
  const offers: FlatRateOffers = {};
  if (inputs.cloudFrontBilling === "flat-rate") {
    return offers;
  }
  const onPlans = estimate({ ...inputs, cloudFrontBilling: "flat-rate" });
  for (const { id, name, plan, total } of onPlans) {
    const now = rows.find((row) => row.id === id)?.total ?? null;
    if (CLOUDFRONT_ROWS.includes(id) && plan && total !== null && now !== null && total < now) {
      offers[id] = { id, name, plan, total };
    }
  }
  return offers;
}

export function headlineOf(rows: BackendEstimate[], offers: FlatRateOffers): Headline {
  const totals = rows.flatMap((row) => (row.total === null ? [] : [row.total]));
  const total = totals.length > 0 ? Math.min(...totals) : null;
  const best = rows
    .flatMap((row) => offers[row.id] ?? [])
    .reduce<FlatRateOffer | null>(
      (lowest, offer) => (lowest === null || offer.total < lowest.total ? offer : lowest),
      null,
    );
  return {
    names: rows.filter((row) => row.total !== null && row.total === total).map((row) => row.name),
    total,
    cheaperOnPlan: best && (total === null || best.total < total) ? best : null,
  };
}
