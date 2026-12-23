import { describe, expect, it } from "vitest";
import {
  barsCaption,
  legendLabel,
  offerNote,
  offerSentence,
  partLabel,
  planLabel,
  pricingPages,
} from "./labels";
import { estimate, type BackendEstimate, type BackendId, type PricingInputs } from "./model";
import { SCENARIOS, type ScenarioId } from "./scenarios";

const BACKENDS: BackendId[] = [
  "s3-cloudfront",
  "r2",
  "cloudflare",
  "mux-basic",
  "mux-plus",
  "bunny-standard",
  "bunny-volume",
  "mediaconvert",
];

function rowOf(
  id: BackendId,
  scenarioId: ScenarioId,
  change: Partial<PricingInputs> = {},
): BackendEstimate {
  const scenario = SCENARIOS.find((entry) => entry.id === scenarioId);
  const row =
    scenario && estimate({ ...scenario.inputs, ...change }).find((entry) => entry.id === id);
  if (!row) {
    throw new Error(`No row ${id} in ${scenarioId}`);
  }
  return row;
}

describe("pricingPages", () => {
  const urls = (id: BackendId, billing: PricingInputs["cloudFrontBilling"]) =>
    pricingPages(id, billing).map((page) => page.url);

  it("links the CloudFront page of the billing the estimate uses", () => {
    expect(urls("s3-cloudfront", "pay-as-you-go")).toEqual([
      "https://aws.amazon.com/s3/pricing/",
      "https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/",
    ]);
    expect(urls("s3-cloudfront", "flat-rate")).toEqual([
      "https://aws.amazon.com/s3/pricing/",
      "https://aws.amazon.com/cloudfront/pricing/",
    ]);
    expect(urls("mediaconvert", "pay-as-you-go")).toEqual([
      "https://aws.amazon.com/mediaconvert/pricing/",
      "https://aws.amazon.com/s3/pricing/",
      "https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/",
    ]);
    expect(urls("mediaconvert", "flat-rate")).toEqual([
      "https://aws.amazon.com/mediaconvert/pricing/",
      "https://aws.amazon.com/s3/pricing/",
      "https://aws.amazon.com/cloudfront/pricing/",
    ]);
  });

  it("never links a price list file, on either billing", () => {
    for (const id of BACKENDS) {
      for (const billing of ["pay-as-you-go", "flat-rate"] as const) {
        const pages = pricingPages(id, billing);
        expect(pages.length, id).toBeGreaterThan(0);
        for (const page of pages) {
          expect(page.url, `${id} on ${billing}`).toContain("/pricing");
          expect(page.url, `${id} on ${billing}`).not.toMatch(/\.json$/);
        }
      }
    }
  });

  it("changes nothing for a host that does not use CloudFront", () => {
    for (const id of BACKENDS.filter(
      (entry) => !["s3-cloudfront", "mediaconvert"].includes(entry),
    )) {
      expect(pricingPages(id, "flat-rate")).toEqual(pricingPages(id, "pay-as-you-go"));
    }
  });
});

describe("partLabel", () => {
  it("gives Bunny's top-up the name its arithmetic uses", () => {
    const row = rowOf("bunny-volume", "solo-creator", { videos: 1, students: 1 });
    const step = row.steps.find((entry) => entry.amount === row.breakdown.plan);
    expect(row.breakdown.plan).toBeGreaterThan(0);
    expect(partLabel(row, "plan")).toBe("Account minimum");
    expect(step?.label).toBe("Account minimum");
  });

  it("calls a CloudFront plan's price a plan fee", () => {
    const row = rowOf("mediaconvert", "growing-school", { cloudFrontBilling: "flat-rate" });
    expect(partLabel(row, "plan")).toBe("Plan fee");
    expect(partLabel(row, "delivery")).toBe("Delivery");
  });
});

describe("legendLabel", () => {
  const bunny = rowOf("bunny-volume", "solo-creator", { videos: 1, students: 1 });
  const onPlan = rowOf("mediaconvert", "growing-school", { cloudFrontBilling: "flat-rate" });

  it("uses the names of the rows that draw the part", () => {
    expect(legendLabel("plan", [bunny])).toBe("Account minimum");
    expect(legendLabel("plan", [onPlan])).toBe("Plan fee");
    expect(legendLabel("plan", [onPlan, bunny])).toBe("Plan fee or account minimum");
    expect(legendLabel("storage", [onPlan, bunny])).toBe("Storage");
  });
});

describe("planLabel", () => {
  it("names the plan a total assumes, and whose it is", () => {
    const flatRate = { cloudFrontBilling: "flat-rate" } as const;
    expect(planLabel(rowOf("s3-cloudfront", "growing-school", flatRate))).toBe(
      "CloudFront Pro plan",
    );
    expect(planLabel(rowOf("mux-basic", "growing-school"))).toBe("Launch plan");
    expect(planLabel(rowOf("mux-basic", "solo-creator"))).toBe("Pay as you go");
    expect(planLabel(rowOf("r2", "growing-school"))).toBeNull();
  });
});

describe("offerNote", () => {
  const offer = { id: "mediaconvert", name: "MediaConvert + S3 + CloudFront" } as const;

  it("reads as an offer and not as the row's own price", () => {
    expect(offerNote({ ...offer, billing: "flat-rate", plan: "Pro", total: 38.89 })).toEqual({
      shown: "Flat rate: $38.89",
      spoken: "It would be $38.89 a month on CloudFront's flat-rate Pro plan.",
    });
    expect(offerNote({ ...offer, billing: "pay-as-you-go", plan: null, total: 2.75 })).toEqual({
      shown: "Pay as you go: $2.75",
      spoken: "It would be $2.75 a month on CloudFront pay as you go.",
    });
  });
});

describe("offerSentence", () => {
  const offer = {
    id: "s3-cloudfront",
    name: "S3 + CloudFront",
    billing: "pay-as-you-go",
    plan: null,
    total: 0.55,
  } as const;

  it("compares the two billings where the row has a total", () => {
    expect(offerSentence(offer, 15)).toBe(
      "CloudFront pay as you go costs less for this traffic, $0.55 in all.",
    );
    expect(offerSentence({ ...offer, billing: "flat-rate", plan: "Pro", total: 20.77 }, 1067)).toBe(
      "CloudFront's flat-rate Pro plan covers this traffic, for $20.77 in all.",
    );
  });

  it("claims no saving over a row without a published price", () => {
    expect(offerSentence(offer, null)).toBe(
      "CloudFront pay as you go has a published price for this traffic, $0.55 in all.",
    );
  });
});

describe("barsCaption", () => {
  it("says what the scale is, and only what the bars show", () => {
    expect(barsCaption({ end: 250, cut: false }, false)).toBe(
      "All bars start at $0 and share one scale, in US dollars a month. Open a row to see its arithmetic.",
    );
    const full = barsCaption({ end: 15_000, cut: true }, true);
    expect(full).toContain("The scale stops at $15K so the cheaper hosts stay readable.");
    expect(full).toContain("The solid part of a bar is its total.");
  });
});
