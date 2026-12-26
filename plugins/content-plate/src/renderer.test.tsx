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

describe("a rendered File block without a name", () => {
  it("is labelled with the file name in its address", () => {
    const html = rendered({ name: undefined, url: "https://example.com/files/handout.pdf" });

    expect(html).toContain("<div>handout.pdf</div>");
    expect(html).toContain('href="https://example.com/files/handout.pdf"');
  });
});

describe("a rendered toggle", () => {
  const block = (type: string, text: string, indent?: number) => ({
    type,
    ...(indent !== undefined && { indent }),
    children: [{ text }],
  });
  const html = renderToString(
    <Renderer
      assetUrls={{}}
      config={[
        block("toggle", "Answer"),
        block("p", "Hidden line", 1),
        block("toggle", "Inner", 1),
        block("p", "Inner line", 2),
        block("p", "Always shown"),
      ]}
    />,
  );
  const [before, outer = ""] = html.split("<details");
  const inner = html.split("<details")[2] ?? "";

  it("is a closed disclosure with its title as the summary", () => {
    expect(before).not.toContain("Answer");
    expect(outer).toMatch(/^[^>]*><summary[^>]*>.*Answer.*<\/summary>.*Hidden line/s);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
  });

  it("holds the toggle inside it, with the content of that one", () => {
    expect(inner).toMatch(
      /^[^>]*><summary[^>]*>.*Inner.*<\/summary>.*Inner line.*<\/details><\/details>/s,
    );
  });

  it("leaves the block after it outside", () => {
    expect(html.indexOf("Always shown")).toBeGreaterThan(html.lastIndexOf("</details>"));
  });

  it("keeps the indent of the blocks inside it", () => {
    expect(outer).toContain("margin-left:24px");
    expect(inner).toContain("margin-left:48px");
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
