import { describe, expect, it } from "vitest";

import type { Asset } from "@/lib/api/types";

import {
  anyAwaited,
  durationText,
  isSelectable,
  isVideo,
  keepReadyRows,
  showsFrame,
  statusText,
} from "./asset-state";

function asset(patch: Partial<Asset> = {}): Asset {
  return {
    id: "ast_1",
    kind: "video",
    contentType: "video/mp4",
    status: "ready",
    url: "https://files.test/clip",
    delivery: "file",
    processingPercent: null,
    failureReason: null,
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...patch,
  } as Asset;
}

const unready = { url: null, delivery: null } as const;

describe("asset state", () => {
  it("words each status", () => {
    expect(statusText(asset({ ...unready, status: "pending" }))).toBe("Waiting for upload");
    expect(statusText(asset({ ...unready, status: "pending" }), true)).toBe(
      "Sent, not confirmed yet",
    );
    expect(statusText(asset({ ...unready, status: "processing" }), true)).toBe("Processing…");
    expect(statusText(asset({ ...unready, status: "processing" }))).toBe("Processing…");
    expect(statusText(asset({ ...unready, status: "processing", processingPercent: 40 }))).toBe(
      "Processing… 40%",
    );
    expect(statusText(asset({ ...unready, status: "processing", processingPercent: 0 }))).toBe(
      "Processing… 0%",
    );
    expect(statusText(asset({ ...unready, status: "failed", failureReason: "too long" }))).toBe(
      "Failed: too long",
    );
    expect(statusText(asset({ ...unready, status: "failed" }))).toBe("Failed");
    expect(statusText(asset())).toBeNull();
  });

  it("only a ready asset can be selected or copied as a link", () => {
    expect(isSelectable(asset())).toBe(true);
    expect(isSelectable(asset({ ...unready, status: "pending" }))).toBe(false);
    expect(isSelectable(asset({ ...unready, status: "processing" }))).toBe(false);
    expect(isSelectable(asset({ ...unready, status: "failed" }))).toBe(false);
    expect(isSelectable(asset(unready))).toBe(false);
  });

  it("a video is recognised by its kind and not its content type", () => {
    expect(isVideo(asset({ contentType: "application/octet-stream" }))).toBe(true);
    expect(isVideo(asset({ kind: "document", contentType: "video/mp4" }))).toBe(false);
  });

  it("a file video shows its frame and an hls video the film icon", () => {
    expect(showsFrame(asset())).toBe(true);
    expect(showsFrame(asset({ delivery: "hls" }))).toBe(false);
    expect(showsFrame(asset({ ...unready, status: "processing" }))).toBe(false);
    expect(showsFrame(asset(unready))).toBe(false);
    expect(showsFrame(asset({ kind: "document", contentType: "application/pdf" }))).toBe(false);
  });

  it("the library refreshes while a shown asset is processing or was sent and not confirmed", () => {
    const none = new Set<string>();
    const processing = asset({ ...unready, status: "processing" });
    expect(anyAwaited([asset(), processing], none)).toBe(true);
    expect(anyAwaited([asset(), asset({ ...unready, status: "failed" })], none)).toBe(false);
    const pending = asset({ ...unready, status: "pending" });
    expect(anyAwaited([pending], none)).toBe(false);
    expect(anyAwaited([pending], new Set(["ast_1"]))).toBe(true);
    expect(anyAwaited([asset()], new Set(["ast_1"]))).toBe(false);
    expect(anyAwaited([], new Set(["ast_1"]))).toBe(false);
  });

  it("a refresh keeps the link of a ready asset that did not change", () => {
    const clip = asset();
    const encoding = asset({ ...unready, id: "ast_2", status: "processing" });
    const clipAgain = asset({ url: "https://files.test/clip?signed=later" });
    const encoded = asset({ id: "ast_2", url: "https://files.test/new", delivery: "hls" });

    const kept = keepReadyRows([clip, encoding], [encoded, clipAgain]);
    expect(kept[0]).toBe(encoded);
    expect(kept[1]).toBe(clip);

    const changed = asset({ updatedAt: "2026-12-02T00:00:00.000Z" });
    expect(keepReadyRows([clip], [changed])[0]).toBe(changed);
    const failed = asset({ ...unready, status: "failed" });
    expect(keepReadyRows([clip], [failed])[0]).toBe(failed);
    expect(keepReadyRows([asset(unready)], [clip])[0]).toBe(clip);
  });

  it("writes a duration", () => {
    expect(durationText(780)).toBe("13:00");
    expect(durationText(3725)).toBe("1:02:05");
    expect(durationText(12.4)).toBe("0:12");
    expect(durationText(null)).toBeNull();
  });
});
