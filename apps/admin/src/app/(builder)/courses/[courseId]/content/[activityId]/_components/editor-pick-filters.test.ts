import { describe, expect, it } from "vitest";

import { pickFilters } from "./editor-pick-filters";

describe("the library picker's filters", () => {
  it("a File block lists the files that can be saved and are delivered as a file", () => {
    expect(pickFilters("file")).toStrictEqual({ downloadable: true, delivery: "file" });
  });

  it.each(["video", "image", "audio"] as const)(
    "a block of kind %s lists its kind alone",
    (kind) => {
      expect(pickFilters(kind)).toStrictEqual({ kind });
    },
  );
});
