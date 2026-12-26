import { describe, expect, it } from "vitest";

import {
  activityAssetUrls,
  activityPublished,
  contentTypeOf,
  draftGrantNotice,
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

describe("draftGrantNotice", () => {
  it("says a person is told at publishing, except for an event, which tells them at once", () => {
    expect(draftGrantNotice("course")).toBe(
      "This course is a draft. The person will be told when it is published.",
    );
    expect(draftGrantNotice("event")).toBe(
      "This event is a draft. The person can open it once it is published.",
    );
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

describe("activityAssetUrls", () => {
  it("maps each file to its url and delivery", () => {
    const files = [
      {
        assetId: "ast_video",
        status: "ready",
        url: "https://files.test/video.m3u8",
        delivery: "hls",
      },
      {
        assetId: "ast_slides",
        status: "ready",
        url: "https://files.test/slides",
        delivery: "file",
      },
      { assetId: "ast_new", status: "processing", url: null, delivery: null },
    ] as Activity["files"];

    expect(activityAssetUrls({ files })).toEqual({
      ast_video: { status: "ready", url: "https://files.test/video.m3u8", delivery: "hls" },
      ast_slides: { status: "ready", url: "https://files.test/slides", delivery: "file" },
      ast_new: { status: "processing", url: null, delivery: null },
    });
    expect(activityAssetUrls({ files: [] })).toEqual({});
  });
});
