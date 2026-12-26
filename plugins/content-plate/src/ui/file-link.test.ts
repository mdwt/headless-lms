import { describe, expect, it } from "vitest";

import { fileLabel, fileLink } from "./file-link";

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

describe("fileLabel", () => {
  it("is the name of the file", () => {
    expect(fileLabel({ name: "Handout", url: "https://example.com/files/a.pdf" })).toBe("Handout");
  });

  it.each([
    ["https://example.com/files/handout.pdf", "handout.pdf"],
    ["https://example.com/files/handout.pdf?version=2#page=3", "handout.pdf"],
    ["https://example.com/files/week%201.pdf", "week 1.pdf"],
    ["https://example.com/files/100%.pdf", "100%.pdf"],
    ["https://example.com/files/", "files"],
    ["https://example.com/", "example.com"],
    ["https://example.com", "example.com"],
    ["example.com/handout.pdf", "example.com/handout.pdf"],
  ])("is taken from the address %s without a name", (url, label) => {
    expect(fileLabel({ url })).toBe(label);
    expect(fileLabel({ name: " ", url })).toBe(label);
  });

  it("is empty without a name and an address", () => {
    expect(fileLabel({})).toBe("");
  });
});
