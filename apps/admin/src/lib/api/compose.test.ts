import { describe, expect, it } from "vitest";

import {
  activityAssetUrls,
  activityPublished,
  contentTypeOf,
  grantTargetOf,
  grantTargetValue,
} from "./compose";
import type { Activity } from "./types";

describe("contentTypeOf", () => {
  it("reads a content id's type off its prefix", () => {
    expect(contentTypeOf("crs_2QZ4mK")).toBe("course");
    expect(contentTypeOf("dwn_2QZ4mK")).toBe("download");
    expect(contentTypeOf("cmy_2QZ4mK")).toBe("community");
    expect(contentTypeOf("evn_2QZ4mK")).toBe("event");
    expect(contentTypeOf("bun_2QZ4mK")).toBeNull();
    expect(contentTypeOf("crs")).toBeNull();
  });
});

describe("activityPublished", () => {
  it("reads a missing published flag as published, as the server and students do", () => {
    expect(activityPublished({})).toBe(true);
    expect(activityPublished({ published: true })).toBe(true);
    expect(activityPublished({ published: false })).toBe(false);
  });
});

describe("grantTargetValue and grantTargetOf", () => {
  it("round-trips a content item and a bundle into the grant's target", () => {
    expect(grantTargetOf(grantTargetValue({ id: "crs_1", type: "course" }))).toEqual({
      contentId: "crs_1",
      bundleId: null,
    });
    expect(grantTargetOf(grantTargetValue({ id: "bun_1", type: "bundle" }))).toEqual({
      contentId: null,
      bundleId: "bun_1",
    });
  });
});

function libraryFile(
  file: Pick<Activity["files"][number], "assetId" | "url" | "delivery" | "downloadUrl">,
): Activity["files"][number] {
  return {
    seq: 0,
    filename: `${file.assetId}.mp4`,
    contentType: "video/mp4",
    size: 1,
    kind: "video",
    ...file,
  };
}

describe("activityAssetUrls", () => {
  it("maps each file to its url, delivery and download link", () => {
    const files = [
      libraryFile({
        assetId: "ast_video",
        url: "https://files.test/video.m3u8",
        delivery: "hls",
        downloadUrl: "https://files.test/video.mp4",
      }),
      libraryFile({
        assetId: "ast_streamed",
        url: "https://files.test/streamed.m3u8",
        delivery: "hls",
        downloadUrl: null,
      }),
      libraryFile({
        assetId: "ast_slides",
        url: "https://files.test/slides",
        delivery: "file",
        downloadUrl: "https://files.test/slides",
      }),
    ];

    expect(activityAssetUrls({ files })).toStrictEqual({
      ast_video: {
        url: "https://files.test/video.m3u8",
        delivery: "hls",
        downloadUrl: "https://files.test/video.mp4",
      },
      ast_streamed: {
        url: "https://files.test/streamed.m3u8",
        delivery: "hls",
        downloadUrl: null,
      },
      ast_slides: {
        url: "https://files.test/slides",
        delivery: "file",
        downloadUrl: "https://files.test/slides",
      },
    });
    expect(activityAssetUrls({ files: [] })).toEqual({});
  });
});
