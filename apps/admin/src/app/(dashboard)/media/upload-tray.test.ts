import { describe, expect, it } from "vitest";

import type { Asset } from "@/lib/api/types";

import { followRow, type UploadItem } from "./upload-tray";

const later: UploadItem = {
  id: "u0",
  assetId: "ast_1",
  name: "clip.mp4",
  progress: 1,
  percent: null,
  reason: "The file was sent, but could not be confirmed yet.",
  status: "later",
};
const row = (patch: Partial<Asset>) => ({ id: "ast_1", failureReason: null, ...patch }) as Asset;

describe("followRow", () => {
  it("keeps what the wait said while the row says nothing new", () => {
    expect(followRow(later, [])).toBe(later);
    expect(followRow(later, [row({ id: "ast_2", status: "ready" })])).toBe(later);
    expect(followRow(later, [row({ status: "pending" })])).toBe(later);
  });

  it("agrees with the row once it moves on", () => {
    expect(followRow(later, [row({ status: "processing" })])).toMatchObject({
      status: "later",
      reason: "The video is in the library and still processing.",
    });
    expect(followRow(later, [row({ status: "ready" })])).toMatchObject({
      status: "done",
      reason: null,
    });
    expect(
      followRow(later, [row({ status: "failed", failureReason: "The video is too long" })]),
    ).toMatchObject({ status: "error", reason: "The video is too long" });
  });

  it("hands back the same upload when it already says what the row says", () => {
    const processing = followRow(later, [row({ status: "processing" })]);
    expect(followRow(processing, [row({ status: "processing" })])).toBe(processing);
    const done = followRow(processing, [row({ status: "ready" })]);
    expect(followRow(done, [])).toBe(done);
  });

  it("leaves every other upload alone", () => {
    const uploading: UploadItem = { ...later, status: "uploading", reason: null };
    expect(followRow(uploading, [row({ status: "failed" })])).toBe(uploading);
  });
});
