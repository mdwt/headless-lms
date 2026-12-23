import { describe, expect, it } from "vitest";

import { fileLink } from "./file-link";

describe("fileLink", () => {
  it("is the url of a file delivered as a file", () => {
    expect(fileLink({ url: "https://files.test/a.pdf", delivery: "file" })).toBe(
      "https://files.test/a.pdf",
    );
  });

  it("is null for a file that plays as HLS", () => {
    expect(fileLink({ url: "https://play.test/m.m3u8", delivery: "hls" })).toBeNull();
  });

  it("is the url of an embedded file, and null without one", () => {
    expect(fileLink({ url: "https://example.com/handout.pdf" })).toBe(
      "https://example.com/handout.pdf",
    );
    expect(fileLink({})).toBeNull();
  });
});
