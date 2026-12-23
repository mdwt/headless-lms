import { describe, expect, it, vi } from "vitest";

import type { Asset, UploadTicket } from "@/lib/api/types";

import { contentTypeOf, sendToLibrary, waitForVideo, type UploadFlowDeps } from "./upload-flow";

function asset(patch: Partial<Asset> = {}): Asset {
  return {
    id: "ast_1",
    kind: "video",
    host: "cloudflare",
    status: "processing",
    processingPercent: null,
    failureReason: null,
    ...patch,
  } as Asset;
}

const PUT_TICKET = {
  asset: asset({ status: "pending", host: "storage" }),
  protocol: "put",
  method: "PUT",
  uploadUrl: "https://storage.test/put",
  headers: { "content-type": "video/mp4" },
  expiresInSeconds: 900,
} as UploadTicket;

const TUS_TICKET = {
  asset: asset({ status: "pending" }),
  protocol: "tus",
  uploadUrl: "https://host.test/tus/1",
  create: false,
  headers: {},
  metadata: {},
  chunkSize: 1024,
  expiresInSeconds: 900,
} as UploadTicket;

function deps(patch: Partial<UploadFlowDeps> = {}) {
  return {
    request: vi.fn(patch.request ?? (async () => PUT_TICKET)),
    put: vi.fn(patch.put ?? (async () => undefined)),
    upload: vi.fn(patch.upload ?? (async () => undefined)),
    confirm: vi.fn(patch.confirm ?? (async () => asset({ status: "ready" }))),
    read: vi.fn(patch.read ?? (async () => asset({ status: "ready" }))),
    sleep: vi.fn(patch.sleep ?? (async () => undefined)),
  } satisfies UploadFlowDeps;
}

function reads(...answers: (Asset | { refused: string } | Error)[]) {
  return async () => {
    const next = answers.shift();
    if (!next) throw new Error("read more often than expected");
    if (next instanceof Error) throw next;
    return next;
  };
}

const clip = new File(["12345"], "clip.mp4", { type: "video/mp4" });

describe("contentTypeOf", () => {
  it("registers a file without a browser type by its extension", () => {
    expect(contentTypeOf({ name: "a.mp4", type: "" })).toBe("video/mp4");
    expect(contentTypeOf({ name: "a.m4v", type: "" })).toBe("video/x-m4v");
    expect(contentTypeOf({ name: "a.mov", type: "" })).toBe("video/quicktime");
    expect(contentTypeOf({ name: "a.mkv", type: "" })).toBe("video/x-matroska");
    expect(contentTypeOf({ name: "a.webm", type: "" })).toBe("video/webm");
    expect(contentTypeOf({ name: "a.ogv", type: "" })).toBe("video/ogg");
    expect(contentTypeOf({ name: "Lesson.One.MKV", type: "" })).toBe("video/x-matroska");
    expect(contentTypeOf({ name: "a.MoV", type: "" })).toBe("video/quicktime");
  });

  it("keeps the browser's type and falls back to application/octet-stream", () => {
    expect(contentTypeOf({ name: "photo.mp4", type: "image/png" })).toBe("image/png");
    expect(contentTypeOf({ name: "notes.xyz", type: "" })).toBe("application/octet-stream");
    expect(contentTypeOf({ name: "mp4", type: "" })).toBe("application/octet-stream");
    expect(contentTypeOf({ name: "a.constructor", type: "" })).toBe("application/octet-stream");
  });
});

describe("sendToLibrary", () => {
  it("a put ticket goes to the PUT and never to the provider upload", async () => {
    const d = deps();
    const onProgress = vi.fn();
    await sendToLibrary(clip, { onProgress }, d);

    expect(d.put).toHaveBeenCalledTimes(1);
    expect(d.put).toHaveBeenCalledWith(
      "https://storage.test/put",
      { "content-type": "video/mp4" },
      clip,
      onProgress,
    );
    expect(d.upload).not.toHaveBeenCalled();
  });

  it("any other ticket goes to the provider upload with the ticket as it is", async () => {
    const chunked = {
      asset: TUS_TICKET.asset,
      protocol: "chunked-put",
      uploadUrl: "https://host.test/chunks",
      chunkSize: 512,
      expiresInSeconds: 900,
    } as UploadTicket;

    for (const ticket of [TUS_TICKET, chunked]) {
      const d = deps({ request: async () => ticket });
      const onProgress = vi.fn();
      const { signal } = new AbortController();
      await sendToLibrary(clip, { onProgress, signal }, d);

      expect(d.upload).toHaveBeenCalledTimes(1);
      const [file, given, options] = d.upload.mock.calls[0]!;
      expect(file).toBe(clip);
      expect(given).toBe(ticket);
      expect(options).toEqual({ onProgress, signal });
      expect(d.put).not.toHaveBeenCalled();
    }
  });

  it("registers with the file's size", async () => {
    const d = deps();
    await sendToLibrary(clip, {}, d);
    expect(d.request).toHaveBeenCalledWith({
      filename: "clip.mp4",
      contentType: "video/mp4",
      size: 5,
    });
  });

  it("passes asFile and contentId when given", async () => {
    const d = deps();
    await sendToLibrary(clip, { contentId: "crs_1", asFile: true }, d);
    expect(d.request).toHaveBeenCalledWith({
      filename: "clip.mp4",
      contentType: "video/mp4",
      size: 5,
      contentId: "crs_1",
      asFile: true,
    });
  });

  it("confirms once after the bytes are sent", async () => {
    for (const ticket of [PUT_TICKET, TUS_TICKET]) {
      const order: string[] = [];
      const send = async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        order.push("sent");
      };
      const processing = asset({ status: "processing" });
      const d = deps({
        request: async () => ticket,
        put: send,
        upload: send,
        confirm: async () => {
          order.push("confirmed");
          return processing;
        },
      });

      expect(await sendToLibrary(clip, {}, d)).toBe(processing);
      expect(order).toEqual(["sent", "confirmed"]);
      expect(d.confirm).toHaveBeenCalledWith("ast_1");
      expect(d.read).not.toHaveBeenCalled();
    }
  });

  it("a refused register and a failed upload come back as a refusal", async () => {
    const refused = deps({ request: async () => ({ refused: "No room" }) });
    expect(await sendToLibrary(clip, {}, refused)).toEqual({ refused: "No room" });
    expect(refused.put).not.toHaveBeenCalled();
    expect(refused.confirm).not.toHaveBeenCalled();

    const failedPut = deps({ put: async () => Promise.reject(new Error("PUT failed")) });
    expect(await sendToLibrary(clip, {}, failedPut)).toEqual({ refused: "PUT failed" });
    expect(failedPut.confirm).not.toHaveBeenCalled();

    const failedTus = deps({
      request: async () => TUS_TICKET,
      upload: async () => Promise.reject(new Error("The host refused the upload (413)")),
    });
    expect(await sendToLibrary(clip, {}, failedTus)).toEqual({
      refused: "The host refused the upload (413)",
    });
    expect(failedTus.confirm).not.toHaveBeenCalled();
  });

  it("an upload that was stopped rejects instead of reading as a failure", async () => {
    const stop = new AbortController();
    const left = new Error("left");
    const d = deps({
      request: async () => TUS_TICKET,
      upload: async () => {
        stop.abort(left);
        throw left;
      },
    });
    await expect(sendToLibrary(clip, { signal: stop.signal }, d)).rejects.toBe(left);
    expect(d.confirm).not.toHaveBeenCalled();
  });
});

describe("waitForVideo", () => {
  it("waits 5 seconds, then 10, then every 15 while the asset is processing", async () => {
    const ready = asset({ status: "ready" });
    const d = deps({ read: reads(asset(), asset(), asset(), ready) });
    const { signal } = new AbortController();

    expect(await waitForVideo(asset(), { signal }, d)).toBe(ready);
    expect(d.sleep.mock.calls).toEqual([
      [5000, signal],
      [10000, signal],
      [15000, signal],
      [15000, signal],
    ]);
  });

  it("reports the processing stage first and then each new percent", async () => {
    const onStage = vi.fn();
    const d = deps({
      read: reads(
        asset({ processingPercent: 40 }),
        asset({ processingPercent: 40 }),
        asset({ processingPercent: 65 }),
        asset({ status: "ready" }),
      ),
    });
    await waitForVideo(asset(), { onStage }, d);

    expect(onStage.mock.calls).toEqual([
      ["processing", null],
      ["processing", 40],
      ["processing", 65],
    ]);
  });

  it("resolves with the ready asset", async () => {
    const ready = asset({ status: "ready" });
    const d = deps();
    const onStage = vi.fn();

    expect(await waitForVideo(ready, { onStage }, d)).toBe(ready);
    expect(onStage).not.toHaveBeenCalled();
    expect(d.sleep).not.toHaveBeenCalled();
    expect(d.read).not.toHaveBeenCalled();
  });

  it("returns the reason when the asset fails", async () => {
    const failed = asset({ status: "failed", failureReason: "The file is not a video" });
    expect(await waitForVideo(failed, {}, deps())).toEqual({ refused: "The file is not a video" });
    expect(await waitForVideo(asset(), {}, deps({ read: reads(failed) }))).toEqual({
      refused: "The file is not a video",
    });
    expect(
      await waitForVideo(asset({ status: "failed", failureReason: null }), {}, deps()),
    ).toEqual({ refused: "The video could not be processed." });
  });

  it("keeps reading a video its host has not seen yet", async () => {
    const pending = asset({ status: "pending" });
    const ready = asset({ status: "ready" });
    const onStage = vi.fn();
    const d = deps({ read: reads(pending, asset(), ready) });

    expect(await waitForVideo(pending, { onStage }, d)).toBe(ready);
    expect(onStage.mock.calls).toEqual([["processing", null]]);
    expect(d.read).toHaveBeenCalledTimes(3);
  });

  it("refuses a file that never reached storage, which only a new upload can move", async () => {
    const d = deps();
    expect(await waitForVideo(asset({ status: "pending", host: "storage" }), {}, d)).toEqual({
      refused: "The file did not arrive. Upload it again.",
    });
    expect(d.read).not.toHaveBeenCalled();
  });

  it("stops reading when the signal aborts", async () => {
    const stop = new AbortController();
    const left = new Error("left");
    const d = deps({
      sleep: async () => {
        stop.abort(left);
      },
    });
    await expect(waitForVideo(asset(), { signal: stop.signal }, d)).rejects.toBe(left);
    expect(d.sleep).toHaveBeenCalledTimes(1);
    expect(d.read).not.toHaveBeenCalled();
  });

  it("passes the status it knows to each read", async () => {
    const d = deps({ read: reads(asset(), asset({ status: "ready" })) });
    await waitForVideo(asset({ status: "pending" }), {}, d);
    expect(d.read.mock.calls).toEqual([
      ["ast_1", "pending"],
      ["ast_1", "processing"],
    ]);
  });

  it("returns a refused read, and gives up only on the third read in a row that is lost", async () => {
    expect(await waitForVideo(asset(), {}, deps({ read: reads({ refused: "Gone" }) }))).toEqual({
      refused: "Gone",
    });

    const lost = new Error("Failed to fetch");
    const ready = asset({ status: "ready" });
    const recovers = deps({ read: reads(lost, lost, asset(), lost, lost, ready) });
    expect(await waitForVideo(asset(), {}, recovers)).toBe(ready);

    const down = deps({ read: reads(lost, lost, lost) });
    await expect(waitForVideo(asset(), {}, down)).rejects.toBe(lost);
  });
});
