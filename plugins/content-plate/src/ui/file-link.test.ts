import { describe, expect, it } from "vitest";

import { fileLink } from "./file-link";

describe("fileLink", () => {
  it("is the download link of the file and not its playback link", () => {
    expect(
      fileLink({
        assetId: "ast_video",
        url: "https://play.test/m.m3u8",
        delivery: "hls",
        downloadUrl: "https://files.test/lesson-1.mp4",
      }),
    ).toBe("https://files.test/lesson-1.mp4");
  });

  it("is null for an asset without a download link", () => {
    expect(
      fileLink({
        assetId: "ast_video",
        url: "https://play.test/m.m3u8",
        delivery: "hls",
        downloadUrl: null,
      }),
    ).toBeNull();
    expect(fileLink({ assetId: "ast_video", url: "https://files.test/a" })).toBeNull();
  });

  it("is the url of a file that is no asset of the host, unless it is a manifest", () => {
    expect(fileLink({ url: "https://example.com/handout.pdf" })).toBe(
      "https://example.com/handout.pdf",
    );
    expect(fileLink({ url: "https://play.test/m.m3u8", delivery: "hls" })).toBeNull();
    expect(fileLink({})).toBeNull();
  });
});
