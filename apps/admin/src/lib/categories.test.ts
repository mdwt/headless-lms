import { describe, expect, it } from "vitest";

import { distinctCategories } from "./categories";

describe("distinctCategories", () => {
  it("lists each category in use once, sorted, without blanks", () => {
    expect(
      distinctCategories([
        { category: "Selling" },
        { category: "Craft" },
        { category: "" },
        { category: "Selling" },
        { category: "business" },
        { category: "  " },
      ]),
    ).toEqual(["business", "Craft", "Selling"]);
  });

  it("is empty when no course has a category", () => {
    expect(distinctCategories([{ category: "" }])).toEqual([]);
  });
});
