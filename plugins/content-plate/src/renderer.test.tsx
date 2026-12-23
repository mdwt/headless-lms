import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { AssetLink } from "@headless-lms/editor";

import { Renderer } from "./renderer";

const rendered = (node: object, link?: AssetLink) =>
  renderToString(
    <Renderer
      assetUrls={link ? { ast_1: link } : {}}
      config={[{ type: "file", name: "lesson-1.mp4", children: [{ text: "" }], ...node }]}
    />,
  );

describe("a rendered File block", () => {
  it("links to the url of a file delivered as a file", () => {
    const html = rendered(
      { assetId: "ast_1" },
      { url: "https://files.test/lesson-1.mp4", delivery: "file" },
    );

    expect(html).toContain('href="https://files.test/lesson-1.mp4"');
    expect(html).toContain("lesson-1.mp4");
  });

  it("shows the name and no link when the file plays as HLS", () => {
    const html = rendered(
      { assetId: "ast_1" },
      { url: "https://play.test/lesson-1.m3u8", delivery: "hls" },
    );

    expect(html).toContain("<div>lesson-1.mp4</div>");
    expect(html).not.toContain("<a");
    expect(html).not.toContain('role="button"');
    expect(html).not.toContain("cursor-pointer");
    expect(html).not.toContain("hover:");
  });

  it("shows the name and no link when the host served no link for the file", () => {
    const html = rendered({ assetId: "ast_1" });

    expect(html).toContain("<div>lesson-1.mp4</div>");
    expect(html).not.toContain("<a");
  });

  it("links to the url of an embedded file", () => {
    expect(rendered({ url: "https://example.com/handout.pdf" })).toContain(
      'href="https://example.com/handout.pdf"',
    );
  });
});
