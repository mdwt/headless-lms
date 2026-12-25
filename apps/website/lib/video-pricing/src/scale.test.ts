import { describe, expect, it } from "vitest";
import { estimate, type BackendId, type PricingInputs } from "./model";
import { costScale, resultsScale, stopAt, stopAfter } from "./scale";
import { SCENARIOS, type ScenarioId } from "./scenarios";

describe("costScale", () => {
  it("draws twice the cost twice as long, from zero", () => {
    const scale = costScale(37_424.42);
    expect(scale.position(0)).toBe(0);
    expect(scale.position(37_424.42)).toBe(100);
    expect(scale.position(20_000)).toBeCloseTo(2 * scale.position(10_000), 1);
  });

  it("puts two to five round ticks inside the largest total", () => {
    expect(costScale(1_067.38).ticks).toEqual([200, 400, 600, 800, 1_000]);
    expect(costScale(37_424.42).ticks).toEqual([10_000, 20_000, 30_000]);
    expect(costScale(31_185_000).ticks).toEqual([10_000_000, 20_000_000, 30_000_000]);
    for (let largest = 5; largest < 1e9; largest *= 1.37) {
      const { ticks } = costScale(largest);
      expect(ticks.length, String(largest)).toBeGreaterThanOrEqual(2);
      expect(ticks.length, String(largest)).toBeLessThanOrEqual(5);
      expect(ticks[ticks.length - 1], String(largest)).toBeLessThanOrEqual(largest);
    }
  });

  it("keeps an axis when nothing costs anything", () => {
    expect(costScale(0).ticks).toEqual([1, 2, 3, 4, 5]);
    expect(costScale(0).position(0)).toBe(0);
  });
});

function resultsFor(id: ScenarioId, change: Partial<PricingInputs> = {}) {
  const scenario = SCENARIOS.find((entry) => entry.id === id);
  if (!scenario) {
    throw new Error(`No scenario ${id}`);
  }
  const rows = estimate({ ...scenario.inputs, ...change });
  const scale = resultsScale(rows);
  const share = (backend: BackendId) =>
    scale.position(rows.find((row) => row.id === backend)?.total ?? NaN);
  return { rows, scale, share };
}

describe("resultsScale", () => {
  it("keeps the cheapest adaptive hosts readable on the default estimate", () => {
    const { scale, share } = resultsFor("growing-school");
    expect(scale.end).toBe(300);
    expect(scale.cut).toBe(true);
    for (const id of ["bunny-volume", "mux-basic", "mux-plus", "bunny-standard"] as const) {
      expect(share(id), id).toBeGreaterThan(13);
    }
    expect(share("cloudflare")).toBeLessThan(100);
  });

  it("ends on a tick, so the end of a cut scale is labelled", () => {
    for (const id of ["growing-school", "large-academy", "multi-tenant-platform"] as const) {
      const { scale } = resultsFor(id);
      expect(scale.cut, id).toBe(true);
      expect(scale.ticks[scale.ticks.length - 1], id).toBe(scale.end);
    }
  });

  it("cuts nothing when every bar is readable on the whole scale", () => {
    const solo = resultsFor("solo-creator");
    expect(solo.scale.cut).toBe(false);
    expect(solo.scale.end).toBe(11);
    const soloOnPlans = resultsFor("solo-creator", { cloudFrontBilling: "flat-rate" });
    expect(soloOnPlans.scale).toMatchObject({ cut: false, end: 16.6 });
    const smallest = resultsFor("solo-creator", { videos: 1, students: 1, newMinutesPerMonth: 0 });
    expect(smallest.scale).toMatchObject({ cut: false, end: 5.06 });
    const onPlans = resultsFor("growing-school", { cloudFrontBilling: "flat-rate" });
    expect(onPlans.scale.cut).toBe(false);
    expect(onPlans.scale.end).toBe(250);
  });

  it("never cuts more than half of the adaptive hosts for one very cheap one", () => {
    for (let videos = 100; videos < 20_000; videos = Math.round(videos * 1.3)) {
      for (const students of [0, 100, 1_000, 10_000, 100_000]) {
        const { rows, scale } = resultsFor("growing-school", { videos, students });
        const totals = rows.flatMap((row) =>
          row.group === "adaptive" && row.total ? [row.total] : [],
        );
        const cut = totals.filter((total) => total > scale.end);
        if (scale.cut) {
          expect(scale.ticks[scale.ticks.length - 1]).toBe(scale.end);
        }
        expect(cut.length, `${videos} videos, ${students} students`).toBeLessThan(
          totals.length / 2,
        );
      }
    }
  });

  it("keeps a scale when nothing costs anything", () => {
    expect(resultsScale([])).toMatchObject({ end: 5, cut: false });
  });
});

describe("stopAfter", () => {
  const stops = [0, 100, 300, 400, 500, 750, 1_000, 2_000, 3_000, 5_000];

  it("goes from a typed value to the next stop, never past it", () => {
    expect(stopAfter(740, stops, 1)).toBe(750);
    expect(stopAfter(600, stops, -1)).toBe(500);
    expect(stopAfter(2_600, stops, 1)).toBe(3_000);
    expect(stopAfter(740, stops, -1)).toBe(500);
  });

  it("goes one stop from a stop", () => {
    expect(stopAfter(500, stops, 1)).toBe(750);
    expect(stopAfter(500, stops, -1)).toBe(400);
  });

  it("comes back to the last stop from a value above it", () => {
    expect(stopAfter(80_000, stops, -1)).toBe(5_000);
    expect(stopAfter(80_000, stops, -2)).toBe(3_000);
  });

  it("counts a longer step from the next stop and stays on the scale", () => {
    expect(stopAfter(740, stops, 3)).toBe(2_000);
    expect(stopAfter(740, stops, 50)).toBe(5_000);
    expect(stopAfter(740, stops, -50)).toBe(0);
    expect(stopAfter(0, stops, -1)).toBe(0);
  });
});

describe("stopAt", () => {
  it("places a value between its stops", () => {
    expect(stopAt(200, [0, 100, 300])).toBe(1.5);
    expect(stopAt(900, [0, 100, 300])).toBe(2);
  });
});
