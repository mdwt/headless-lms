import { describe, expect, it } from "vitest";
import { DEFAULT_STATE, hasEstimate, writeState } from "./state";
import { WAIT_FOR_ADDRESS } from "./waiting";

function waitsOn(search: string): boolean {
  const dataset: Record<string, string> = {};
  const run = new Function("location", "document", WAIT_FOR_ADDRESS);
  run({ search }, { currentScript: { parentElement: { dataset } } });
  return "waiting" in dataset;
}

describe("WAIT_FOR_ADDRESS", () => {
  it("holds the prerendered estimate back when the address carries one", () => {
    expect(waitsOn(`?${writeState(DEFAULT_STATE, "")}`)).toBe(true);
    expect(waitsOn("?videos=10")).toBe(true);
    expect(waitsOn("?cloudfront=flat-rate")).toBe(true);
  });

  it("leaves it on screen for any other address", () => {
    expect(waitsOn("")).toBe(false);
    expect(waitsOn("?utm_source=newsletter")).toBe(false);
  });

  it("waits on the same addresses the calculator opens as a link", () => {
    for (const search of ["", "?utm_source=newsletter", "?videos=10", "?utm_source=a&sea=20"]) {
      expect(hasEstimate(search), search).toBe(waitsOn(search));
    }
  });
});
