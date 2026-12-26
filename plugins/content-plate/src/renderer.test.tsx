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

describe("a rendered video block", () => {
  const video = (link: AssetLink) => rendered({ type: "video", assetId: "ast_1", name: "" }, link);

  it("tells the learner that the video is still processing", () => {
    const html = video({ status: "processing", url: null, delivery: null });

    expect(html).toContain("This video is still processing.");
    expect(html).toContain('role="status"');
    expect(html).not.toContain("vds-video-layout");
  });

  it("tells the learner that a failed video is not available, and not why", () => {
    const html = video({ status: "failed", url: null, delivery: null, reason: "bad input" });

    expect(html).toContain("This video is not available.");
    expect(html).not.toContain("bad input");
  });

  it("plays once the host serves its link, from the same stored content", () => {
    const html = video({ status: "ready", url: "https://play.test/m.m3u8", delivery: "hls" });

    expect(html).toContain("vds-video-layout");
    expect(html).not.toContain("still processing");
  });
});
