import { describe, expect, it } from "vitest";
import { moveStart } from "./reorder";

describe("moveStart", () => {
  it("starts a settled row from the place it leaves", () => {
    expect(moveStart(200, 0, 50)).toBe(150);
    expect(moveStart(50, 0, 200)).toBe(-150);
  });

  it("starts an interrupted row from where it is on screen", () => {
    const top = 100;
    const start = moveStart(50, 80, top);
    expect(top + start).toBe(50 + 80);
  });
});
