import { describe, expect, it } from "vitest";
import { flatRateOffers, headlineOf } from "./headline";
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
    flatRateOffers(inputs, rows),
  );
}

describe("headlineOf", () => {
  it("names a CloudFront plan that beats the cheapest total", () => {
    expect(headline(inputsOf("growing-school"), "adaptive")).toEqual({
      names: ["Bunny Volume"],
      total: 40.92,
      cheaperOnPlan: {
        id: "mediaconvert",
        name: "MediaConvert + S3 + CloudFront",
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
      cheaperOnPlan: null,
    });
  });

  it("never holds back a lower total that an offer shows", () => {
    for (const students of [0, 50, 200, 1_000, 5_000, 20_000]) {
      for (const minutesPerStudent of [10, 90, 600]) {
        const inputs = { ...inputsOf("growing-school"), students, minutesPerStudent };
        const rows = estimate(inputs);
        const offers = flatRateOffers(inputs, rows);
        for (const group of ["adaptive", "file"] as const) {
          const inGroup = rows.filter((row) => row.group === group);
          const shown = headlineOf(inGroup, offers);
          const lowest = Math.min(
            ...inGroup.flatMap((row) => [row.total ?? Infinity, offers[row.id]?.total ?? Infinity]),
          );
          expect(Math.min(shown.total ?? Infinity, shown.cheaperOnPlan?.total ?? Infinity)).toBe(
            lowest,
          );
        }
      }
    }
  });

  it("names every host that ties for the lowest total", () => {
    expect(headline(inputsOf("solo-creator"), "adaptive")).toEqual({
      names: ["Mux basic", "Mux plus"],
      total: 0,
      cheaperOnPlan: null,
    });
  });

  it("offers a plan only where it lowers the row's own total", () => {
    const inputs = inputsOf("solo-creator");
    expect(flatRateOffers(inputs, estimate(inputs))).toEqual({});
    const school = inputsOf("growing-school");
    expect(flatRateOffers(school, estimate(school))["s3-cloudfront"]).toEqual({
      id: "s3-cloudfront",
      name: "S3 + CloudFront",
      plan: "Pro",
      total: 20.77,
    });
  });
});
