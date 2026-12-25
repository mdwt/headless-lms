import { describe, expect, it } from "vitest";
import { absoluteLinks, widgetNotes } from "./plain";

const site = "https://example.test";

describe("absoluteLinks", () => {
  it("a link to a page of the site gets the site's address and keeps its anchor", () => {
    expect(absoluteLinks("See [Mux](/docs/video-hosting/mux#limits).", site)).toBe(
      "See [Mux](https://example.test/docs/video-hosting/mux#limits).",
    );
  });

  it("every link of a table row is changed", () => {
    expect(absoluteLinks("| [A](/a) | [B](/b) |", site)).toBe(
      "| [A](https://example.test/a) | [B](https://example.test/b) |",
    );
  });

  it("anchors, other sites and protocol-relative links stay as they are", () => {
    const body = "[A](#limits) [B](https://mux.com/docs) [C](//cdn.test/x)";
    expect(absoluteLinks(body, site)).toBe(body);
  });

  it("code blocks stay as they are", () => {
    const body = "```md\n[A](/a)\n```";
    expect(absoluteLinks(body, site)).toBe(body);
  });
});

describe("widgetNotes", () => {
  it("a component alone on its line becomes a sentence with the page's address", () => {
    expect(widgetNotes("Before\n\n<Calculator />\n\nAfter", `${site}/pricing`)).toBe(
      "Before\n\nThis part of the page is interactive: https://example.test/pricing\n\nAfter",
    );
  });

  it("a component in a code block stays as it is", () => {
    const body = "```tsx\n<Calculator />\n```";
    expect(widgetNotes(body, `${site}/pricing`)).toBe(body);
  });
});
