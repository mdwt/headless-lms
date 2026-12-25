import { describe, expect, it } from "vitest";
import { barOf } from "./bar";
import { estimate, type BackendId, type PricingInputs } from "./model";
import { costScale, resultsScale } from "./scale";
import { SCENARIOS, type ScenarioId } from "./scenarios";

function barsFor(id: ScenarioId, change: Partial<PricingInputs> = {}) {
  const scenario = SCENARIOS.find((entry) => entry.id === id);
  if (!scenario) {
    throw new Error(`No scenario ${id}`);
  }
  const rows = estimate({ ...scenario.inputs, ...change });
  const scale = resultsScale(rows);
  const row = (backend: BackendId) => {
    const found = rows.find((entry) => entry.id === backend);
    if (!found) {
      throw new Error(`No row ${backend}`);
    }
    return found;
  };
  return { rows, scale, row, bar: (backend: BackendId) => barOf(row(backend), scale) };
}

describe("barOf", () => {
  it("draws every part of every uncut bar at its own dollars", () => {
    for (const { id } of SCENARIOS) {
      const { rows, scale } = barsFor(id);
      for (const row of rows) {
        const bar = barOf(row, scale);
        if (bar.cut) {
          continue;
        }
        for (const part of new Set(bar.segments.map((segment) => segment.id))) {
          const drawn = bar.segments
            .filter((segment) => segment.id === part)
            .reduce((sum, segment) => sum + segment.to - segment.from, 0);
          expect(drawn, `${id} ${row.id} ${part}`).toBeCloseTo(row.breakdown[part], 1);
        }
      }
    }
  });

  it("ends the solid part of a Mux bar at its total and hatches what the plan covers", () => {
    const { row, bar } = barsFor("growing-school");
    for (const id of ["mux-basic", "mux-plus"] as const) {
      const { segments } = bar(id);
      const solid = segments.filter((segment) => !segment.covered);
      const covered = segments.filter((segment) => segment.covered);
      expect(solid[solid.length - 1].to).toBeCloseTo(row(id).total ?? NaN, 1);
      expect(covered.reduce((sum, segment) => sum + segment.to - segment.from, 0)).toBeCloseTo(
        -row(id).breakdown.plan,
        1,
      );
    }
  });

  it("draws usage a plan covers whole as covered, under a total of zero", () => {
    const { row, bar } = barsFor("solo-creator");
    expect(row("mux-basic").total).toBe(0);
    expect(bar("mux-basic").segments).toEqual([{ id: "storage", covered: true, from: 0, to: 1.2 }]);
  });

  it("stops a bar at the end of the scale and marks it cut", () => {
    const { scale, bar } = barsFor("growing-school");
    const { cut, segments } = bar("s3-cloudfront");
    expect(cut).toBe(true);
    expect(segments[segments.length - 1].to).toBe(scale.end);
    expect(bar("cloudflare").cut).toBe(false);
  });

  it("draws a part that is small beside its total but visible on a cut scale", () => {
    const { scale, row, bar } = barsFor("large-academy");
    const { storage } = row("s3-cloudfront").breakdown;
    expect(storage / scale.end).toBeGreaterThan(0.005);
    expect(bar("s3-cloudfront").segments[0]).toMatchObject({ id: "storage", from: 0, to: storage });
  });

  it("draws nothing without a price or without a cost", () => {
    const { bar } = barsFor("multi-tenant-platform", { cloudFrontBilling: "flat-rate" });
    expect(bar("s3-cloudfront").segments).toEqual([]);
    const idle = barsFor("solo-creator", { videos: 0, students: 0, newMinutesPerMonth: 0 });
    expect(barOf(idle.row("r2"), costScale(5)).segments).toEqual([]);
  });
});
