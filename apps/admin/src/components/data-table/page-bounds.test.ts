import { describe, expect, it } from "vitest";

import { pastLastPage } from "./page-bounds";

describe("pastLastPage", () => {
  it("is the last page when the page asked for is past it", () => {
    expect(pastLastPage(43, 4, 20)).toBe(3);
    expect(pastLastPage(40, 3, 20)).toBe(2);
  });

  it("is null on a page that has rows, and for an empty list", () => {
    expect(pastLastPage(43, 3, 20)).toBeNull();
    expect(pastLastPage(0, 2, 20)).toBeNull();
  });
});
