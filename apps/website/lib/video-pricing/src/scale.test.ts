import { describe, expect, it } from "vitest";
import { costScale } from "./scale";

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
