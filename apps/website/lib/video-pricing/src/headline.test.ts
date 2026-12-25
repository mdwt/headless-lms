import { describe, expect, it } from "vitest";
import { billingOffers, headlineOf } from "./headline";
import { estimate, type BackendEstimate, type PricingInputs } from "./model";
import { SCENARIOS, type ScenarioId } from "./scenarios";

function inputsOf(id: ScenarioId): PricingInputs {
  const scenario = SCENARIOS.find((entry) => entry.id === id);
  if (!scenario) {
    throw new Error(`No scenario ${id}`);
  }
  return scenario.inputs;
}

function headline(inputs: PricingInputs, group: BackendEstimate["group"]) {
  const rows = estimate(inputs);
  return headlineOf(
    rows.filter((row) => row.group === group),
    billingOffers(inputs, rows),
  );
}

describe("headlineOf", () => {
  it("names a CloudFront plan that beats the cheapest total", () => {
    expect(headline(inputsOf("growing-school"), "adaptive")).toEqual({
      names: ["Bunny Volume"],
      total: 40.92,
      cheaperOffer: {
        id: "mediaconvert",
        name: "MediaConvert + S3 + CloudFront",
        billing: "flat-rate",
        plan: "Pro",
        total: 38.89,
      },
    });
  });

  it("names the plan's host itself once billing is flat rate", () => {
    const inputs: PricingInputs = {
      ...inputsOf("growing-school"),
      cloudFrontBilling: "flat-rate",
    };
    expect(headline(inputs, "adaptive")).toEqual({
      names: ["MediaConvert + S3 + CloudFront"],
      total: 38.89,
      cheaperOffer: null,
    });
  });

  it("never holds back a lower total that an offer shows", () => {
    for (const cloudFrontBilling of ["pay-as-you-go", "flat-rate"] as const) {
      for (const students of [0, 50, 200, 1_000, 5_000, 20_000]) {
        for (const minutesPerStudent of [10, 90, 600]) {
          const inputs = {
            ...inputsOf("growing-school"),
            students,
            minutesPerStudent,
            cloudFrontBilling,
          };
          const rows = estimate(inputs);
          const offers = billingOffers(inputs, rows);
          for (const group of ["adaptive", "file"] as const) {
            const inGroup = rows.filter((row) => row.group === group);
            const shown = headlineOf(inGroup, offers);
            const lowest = Math.min(
              ...inGroup.flatMap((row) => [
                row.total ?? Infinity,
                offers[row.id]?.total ?? Infinity,
              ]),
            );
            expect(Math.min(shown.total ?? Infinity, shown.cheaperOffer?.total ?? Infinity)).toBe(
              lowest,
            );
          }
        }
      }
    }
  });

  it("names every host that ties for the lowest total", () => {
    expect(headline(inputsOf("solo-creator"), "adaptive")).toEqual({
      names: ["Mux basic", "Mux plus"],
      total: 0,
      cheaperOffer: null,
    });
  });

  it("offers a plan only where it lowers the row's own total", () => {
    const inputs = inputsOf("solo-creator");
    expect(billingOffers(inputs, estimate(inputs))).toEqual({});
    const school = inputsOf("growing-school");
    expect(billingOffers(school, estimate(school))["s3-cloudfront"]).toEqual({
      id: "s3-cloudfront",
      name: "S3 + CloudFront",
      billing: "flat-rate",
      plan: "Pro",
      total: 20.77,
    });
  });
  it("offers pay as you go where a flat-rate plan costs more", () => {
    const inputs: PricingInputs = {
      ...inputsOf("solo-creator"),
      cloudFrontBilling: "flat-rate",
    };
    expect(billingOffers(inputs, estimate(inputs))).toEqual({
      "s3-cloudfront": {
        id: "s3-cloudfront",
        name: "S3 + CloudFront",
        billing: "pay-as-you-go",
        plan: null,
        total: 0.55,
      },
      mediaconvert: {
        id: "mediaconvert",
        name: "MediaConvert + S3 + CloudFront",
        billing: "pay-as-you-go",
        plan: null,
        total: 2.75,
      },
    });
  });

  it("offers pay as you go where no flat-rate plan has a published price", () => {
    const inputs: PricingInputs = {
      ...inputsOf("multi-tenant-platform"),
      students: 2_000_000,
      cloudFrontBilling: "flat-rate",
    };
    const rows = estimate(inputs);
    const payAsYouGo = estimate({ ...inputs, cloudFrontBilling: "pay-as-you-go" });
    const offers = billingOffers(inputs, rows);
    for (const id of ["s3-cloudfront", "mediaconvert"] as const) {
      expect(rows.find((row) => row.id === id)?.total, id).toBeNull();
      expect(offers[id], id).toMatchObject({
        billing: "pay-as-you-go",
        plan: null,
        total: payAsYouGo.find((row) => row.id === id)?.total,
      });
    }
  });

  it("offers nothing where the chosen billing is already the cheaper one", () => {
    const inputs: PricingInputs = {
      ...inputsOf("growing-school"),
      cloudFrontBilling: "flat-rate",
    };
    expect(billingOffers(inputs, estimate(inputs))).toEqual({});
  });

  it("puts a pay-as-you-go offer in the headline when it beats every total", () => {
    const inputs: PricingInputs = {
      ...inputsOf("solo-creator"),
      cloudFrontBilling: "flat-rate",
    };
    const rows = estimate(inputs);
    const onlyCloudFront = rows.filter((row) => row.id === "mediaconvert");
    expect(headlineOf(onlyCloudFront, billingOffers(inputs, rows))).toMatchObject({
      total: 16.6,
      cheaperOffer: { billing: "pay-as-you-go", total: 2.75 },
    });
  });
});
