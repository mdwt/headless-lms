import { describe, expect, it } from "vitest";
import { drawnParts } from "./drawn-parts";
import { estimate, type BackendId, type PricingInputs } from "./model";
import { SCENARIOS, type ScenarioId } from "./scenarios";

function drawnFor(id: ScenarioId, change: Partial<PricingInputs> = {}) {
  const scenario = SCENARIOS.find((entry) => entry.id === id);
  if (!scenario) {
    throw new Error(`No scenario ${id}`);
  }
  const rows = estimate({ ...scenario.inputs, ...change });
  return Object.fromEntries(rows.map((row) => [row.id, drawnParts(row)])) as Record<
    BackendId,
    ReturnType<typeof drawnParts>
  >;
}

describe("drawnParts", () => {
  it("leaves out a part under half a percent of its bar", () => {
    const drawn = drawnFor("growing-school");
    expect(drawn.mediaconvert).toEqual(["storage", "encoding", "delivery"]);
    expect(Object.values(drawn).flat()).not.toContain("requests");
  });

  it("keeps a small part at or above half a percent of its bar", () => {
    expect(drawnFor("multi-tenant-platform").mediaconvert).toContain("requests");
  });

  it("draws usage under a total of zero, and nothing without a published price", () => {
    expect(drawnFor("solo-creator")["mux-basic"]).toEqual(["storage"]);
    const onPlan = drawnFor("multi-tenant-platform", { cloudFrontBilling: "flat-rate" });
    expect(onPlan["s3-cloudfront"]).toEqual([]);
  });
});
