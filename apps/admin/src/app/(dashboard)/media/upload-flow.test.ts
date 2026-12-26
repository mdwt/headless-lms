import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { redirect } from "next/navigation";
import type { UploadError } from "@headless-lms/video-upload";

import type { Asset, UploadTicket } from "@/lib/api/types";

import type { Refusal } from "@/lib/api/refusal";

import {
  contentTypeOf,
  sendFailureText,
  sendToLibrary,
  isNotReady,
  waitForVideo,
  type UploadFlowDeps,
} from "./upload-flow";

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
    remove: vi.fn(patch.remove ?? (async () => null)),
    sleep: vi.fn(patch.sleep ?? (async () => undefined)),
  } satisfies UploadFlowDeps;
}

function answers(...list: (Asset | Refusal | Error)[]) {
  return async () => {
    const next = list.shift();
    if (!next) throw new Error("asked more often than expected");
    if (next instanceof Error) throw next;
    return next;
  };
}

const down: Refusal = { refused: "Bad gateway", status: 502 };
const busy: Refusal = { refused: "Too many requests", status: 429 };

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
      { onProgress },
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
      await sendToLibrary(clip, { onProgress }, d);

      expect(d.upload).toHaveBeenCalledTimes(1);
      const [file, given, options] = d.upload.mock.calls[0]!;
      expect(file).toBe(clip);
      expect(given).toBe(ticket);
      expect(options).toEqual({ onProgress });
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

  it("confirms a storage file after its bytes are sent", async () => {
    const order: string[] = [];
    const ready = asset({ status: "ready", host: "storage" });
    const d = deps({
      put: async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        order.push("sent");
      },
      confirm: async () => {
        order.push("confirmed");
        return ready;
      },
    });

    expect(await sendToLibrary(clip, {}, d)).toBe(ready);
    expect(order).toEqual(["sent", "confirmed"]);
    expect(d.confirm).toHaveBeenCalledWith("ast_1");
  });

  it("leaves the confirm of a hosted video to the wait", async () => {
    const d = deps({ request: async () => TUS_TICKET });
    expect(await sendToLibrary(clip, {}, d)).toBe(TUS_TICKET.asset);
    expect(d.confirm).not.toHaveBeenCalled();
  });

  it("confirms a storage file again after a lost confirm, and gives up after three", async () => {
    const ready = asset({ status: "ready", host: "storage" });
    const recovers = deps({ confirm: answers(new Error("Failed to fetch"), down, ready) });
    expect(await sendToLibrary(clip, {}, recovers)).toBe(ready);
    expect(recovers.sleep.mock.calls.map(([ms]) => ms)).toEqual([5000, 10000]);

    const lost = deps({ confirm: answers(down, busy, down) });
    expect(await sendToLibrary(clip, {}, lost)).toEqual({
      refused: "The file was sent, but could not be confirmed yet.",
      code: "upload_unconfirmed",
      assetId: "ast_1",
    });
    expect(lost.confirm).toHaveBeenCalledTimes(3);
    expect(lost.remove).not.toHaveBeenCalled();
  });

  it("says when the bytes are sent, before the file is confirmed", async () => {
    const order: string[] = [];
    const onSent = () => order.push("sent");
    const stored = deps({
      put: async () => void order.push("put"),
      confirm: async () => {
        order.push("confirm");
        return asset({ status: "ready", host: "storage" });
      },
    });
    await sendToLibrary(clip, { onSent }, stored);
    expect(order).toEqual(["put", "sent", "confirm"]);

    const hosted = vi.fn();
    await sendToLibrary(clip, { onSent: hosted }, deps({ request: async () => TUS_TICKET }));
    expect(hosted).toHaveBeenCalledTimes(1);

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failed = vi.fn();
    const refuse = async () => Promise.reject(new Error("no"));
    await sendToLibrary(clip, { onSent: failed }, deps({ put: refuse }));
    expect(failed).not.toHaveBeenCalled();
  });

  it("removes a file that never reached storage, and asks for it again", async () => {
    const order: string[] = [];
    const d = deps({
      confirm: async () => asset({ status: "pending", host: "storage" }),
      remove: async (id) => {
        await Promise.resolve();
        order.push(`removed ${id}`);
        return null;
      },
    });
    const answer = await sendToLibrary(clip, {}, d);
    order.push("answered");
    expect(answer).toEqual({ refused: "The file did not arrive. Upload it again." });
    expect(order).toEqual(["removed ast_1", "answered"]);
    expect(d.confirm).toHaveBeenCalledTimes(1);
  });

  it("returns a refused confirm of a storage file at once", async () => {
    const forbidden = { refused: "Not allowed", status: 403 };
    const d = deps({ confirm: answers(forbidden) });
    expect(await sendToLibrary(clip, {}, d)).toBe(forbidden);
    expect(d.sleep).not.toHaveBeenCalled();
  });

  it("returns a refused register and sends nothing", async () => {
    const d = deps({ request: async () => ({ refused: "No room" }) });
    expect(await sendToLibrary(clip, {}, d)).toEqual({ refused: "No room" });
    expect(d.put).not.toHaveBeenCalled();
    expect(d.confirm).not.toHaveBeenCalled();
    expect(d.remove).not.toHaveBeenCalled();
  });

  it("deletes the asset it registered when the bytes could not be sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fail = async () => Promise.reject(new Error("internal words"));
    for (const d of [
      deps({ put: fail }),
      deps({ request: async () => TUS_TICKET, upload: fail }),
      deps({ put: fail, remove: async () => ({ refused: "Not allowed", status: 403 }) }),
      deps({ put: fail, remove: async () => Promise.reject(new Error("Failed to fetch")) }),
    ]) {
      expect(await sendToLibrary(clip, {}, d)).toEqual({
        refused: "The file could not be sent. Upload it again.",
      });
      expect(d.remove.mock.calls).toEqual([["ast_1"]]);
      expect(d.confirm).not.toHaveBeenCalled();
    }
  });

  it("tells the caller the ticket before the bytes are sent", async () => {
    const order: string[] = [];
    await sendToLibrary(
      clip,
      { onTicket: ({ asset: { id }, protocol }) => order.push(`${protocol} ${id}`) },
      deps({ put: async () => void order.push("bytes") }),
    );
    expect(order).toEqual(["put ast_1", "bytes"]);
  });

  it.each([PUT_TICKET, TUS_TICKET])(
    "logs why a send failed without the link it was sent to",
    async (ticket) => {
      const log = vi.spyOn(console, "error").mockReset();
      const fail = async () => {
        const cause = new Error(`tus: PATCH ${ticket.uploadUrl} failed`);
        const err = new Error("The upload was refused.", { cause });
        throw Object.assign(err, { code: "upload_refused", status: 403, url: ticket.uploadUrl });
      };
      await sendToLibrary(clip, {}, deps({ request: async () => ticket, put: fail, upload: fail }));

      expect(log.mock.calls).toEqual([
        [
          "upload failed:",
          { code: "upload_refused", status: 403, message: "The upload was refused." },
        ],
      ]);
      const logged = inspect(log.mock.calls, { depth: null, showHidden: true });
      expect(logged).not.toContain(new URL(ticket.uploadUrl).host);
    },
  );

  it.each([PUT_TICKET, TUS_TICKET])(
    "hands the signal to the send, and removes the asset of a send that was stopped",
    async (ticket) => {
      const log = vi.spyOn(console, "error").mockReset();
      const stop = new AbortController();
      const reason = new Error("block deleted");
      const stopped = async (signal?: AbortSignal) => {
        expect(signal).toBe(stop.signal);
        stop.abort(reason);
        throw reason;
      };
      const d = deps({
        request: async () => ticket,
        put: (_url, _headers, _file, { signal }) => stopped(signal),
        upload: (_file, _ticket, options) => stopped(options?.signal),
      });
      await expect(sendToLibrary(clip, { signal: stop.signal }, d)).rejects.toBe(reason);
      expect(d.remove.mock.calls).toEqual([["ast_1"]]);
      expect(log).not.toHaveBeenCalled();
    },
  );

  it("sends nothing when it was stopped while it was registered, or before", async () => {
    const stop = new AbortController();
    const d = deps({
      request: async () => {
        stop.abort();
        return PUT_TICKET;
      },
    });
    await expect(sendToLibrary(clip, { signal: stop.signal }, d)).rejects.toThrow();
    expect(d.put).not.toHaveBeenCalled();
    expect(d.remove.mock.calls).toEqual([["ast_1"]]);

    const before = deps();
    await expect(sendToLibrary(clip, { signal: stop.signal }, before)).rejects.toThrow();
    expect(before.request).not.toHaveBeenCalled();
  });
});

describe("sendFailureText", () => {
  const failure = (code: UploadError["code"], status?: number): UploadError =>
    Object.assign(new Error("Cloudflare Stream refused the upload (413): words"), { code, status });

  it("reads the code and the status, and never the words", () => {
    const refused =
      "The upload was refused, which can happen when it takes too long. Upload the file again.";
    expect(sendFailureText(failure("upload_refused", 413))).toBe(
      "The file is too large to upload. Upload a smaller one.",
    );
    expect(sendFailureText(failure("upload_refused", 403))).toBe(refused);
    expect(sendFailureText(failure("upload_refused"))).toBe(refused);
    expect(sendFailureText(failure("upload_interrupted"))).toBe(
      "The upload was interrupted while the file was being sent. Upload it again.",
    );
  });

  it("does not ask for the file again when this app is built for another provider", () => {
    expect(sendFailureText(failure("upload_unsupported"))).toBe(
      "This admin app is built for another video provider than the server uses, so uploading the file again will not help. Tell the person who runs the site.",
    );
  });

  it("keeps any other error's words to itself", () => {
    for (const other of [new Error("refused the upload (413)"), undefined, "no"]) {
      expect(sendFailureText(other)).toBe("The file could not be sent. Upload it again.");
    }
  });
});

describe("waitForVideo", () => {
  it("waits 5 seconds, then 10, then every 15 while the asset is processing", async () => {
    const ready = asset({ status: "ready" });
    const d = deps({ read: answers(asset(), asset(), asset(), ready) });
    const { signal } = new AbortController();

    expect(await waitForVideo(asset(), { signal }, d)).toBe(ready);
    expect(d.sleep.mock.calls).toEqual([
      [5000, signal],
      [10000, signal],
      [15000, signal],
      [15000, signal],
    ]);
  });

  it("ends at processing when that is all the caller waits for", async () => {
    const processing = asset({ status: "processing" });
    const d = deps({ confirm: answers(asset({ status: "pending" }), processing) });
    const pending = asset({ status: "pending" });

    expect(await waitForVideo(pending, { until: "processing" }, d)).toBe(processing);
    expect(d.read).not.toHaveBeenCalled();
    expect(d.sleep).toHaveBeenCalledTimes(1);
  });

  it("reports the processing stage first and then each new percent", async () => {
    const onStage = vi.fn();
    const d = deps({
      read: answers(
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
    expect(await waitForVideo(asset(), {}, deps({ read: answers(failed) }))).toEqual({
      refused: "The file is not a video",
    });
    expect(
      await waitForVideo(asset({ status: "failed", failureReason: null }), {}, deps()),
    ).toEqual({ refused: "The video could not be processed." });
  });

  it("confirms while the video is pending and reads once it is processing", async () => {
    const calls: string[] = [];
    const pending = asset({ status: "pending" });
    const ready = asset({ status: "ready" });
    const confirms = [pending, pending, asset()];
    const d = deps({
      confirm: async () => {
        calls.push("confirm");
        return confirms.shift()!;
      },
      read: async () => {
        calls.push("read");
        return ready;
      },
      sleep: async (ms) => {
        calls.push(`sleep ${ms}`);
      },
    });
    const onStage = vi.fn();

    expect(await waitForVideo(pending, { onStage }, d)).toBe(ready);
    expect(calls).toEqual([
      "confirm",
      "sleep 5000",
      "confirm",
      "sleep 10000",
      "confirm",
      "sleep 15000",
      "read",
    ]);
    expect(onStage.mock.calls).toEqual([["processing", null]]);
  });

  it("reports no stage while the video is still pending", async () => {
    const pending = asset({ status: "pending" });
    const onStage = vi.fn();
    const down = { refused: "Bad gateway", status: 502 };
    const d = deps({ confirm: answers(pending, pending, down, down, down) });

    expect(await waitForVideo(pending, { onStage }, d)).toMatchObject({
      code: "upload_unconfirmed",
    });
    expect(onStage).not.toHaveBeenCalled();
  });

  it("confirms a sent video even when its view was left, and then stops", async () => {
    const left = new Error("left");
    const d = deps({ confirm: async () => asset() });
    await expect(
      waitForVideo(asset({ status: "pending" }), { signal: AbortSignal.abort(left) }, d),
    ).rejects.toBe(left);
    expect(d.confirm).toHaveBeenCalledTimes(1);
    expect(d.sleep).not.toHaveBeenCalled();
  });

  it("stops asking for a video that stays pending after 15 minutes", async () => {
    const pending = asset({ status: "pending" });
    const d = deps({ confirm: async () => pending });
    expect(await waitForVideo(pending, {}, d)).toMatchObject({ code: "upload_unconfirmed" });
    const waited = d.sleep.mock.calls.reduce((total, [ms]) => total + ms, 0);
    expect(waited).toBe(15 * 60_000);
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
    const d = deps({ read: answers(asset(), asset({ status: "ready" })) });
    await waitForVideo(asset(), {}, d);
    expect(d.read.mock.calls).toEqual([
      ["ast_1", "processing"],
      ["ast_1", "processing"],
    ]);
  });

  it.each([
    ["cannot be sent", new Error("Failed to fetch")],
    ["is answered with a server error", down],
    ["is answered with 429", busy],
  ])("tries again after a read or a confirm that %s", async (_, lost) => {
    const ready = asset({ status: "ready" });

    const reading = deps({ read: answers(lost, lost, asset(), lost, lost, ready) });
    expect(await waitForVideo(asset(), {}, reading)).toBe(ready);

    const confirming = deps({ confirm: answers(lost, lost, ready) });
    expect(await waitForVideo(asset({ status: "pending" }), {}, confirming)).toBe(ready);
    expect(confirming.sleep.mock.calls.map(([ms]) => ms)).toEqual([5000, 10000]);
  });

  it("after three lost answers in a row says where the file is, not that the upload failed", async () => {
    const processing = {
      refused: "The video is in the library and still processing.",
      code: "upload_processing",
      assetId: "ast_1",
    };
    const unconfirmed = {
      refused: "The file was sent, but could not be confirmed yet.",
      code: "upload_unconfirmed",
      assetId: "ast_1",
    };
    const lost = new Error("Failed to fetch");

    const reading = deps({ read: answers(lost, down, busy) });
    expect(await waitForVideo(asset(), {}, reading)).toEqual(processing);
    expect(reading.read).toHaveBeenCalledTimes(3);

    const confirming = deps({ confirm: answers(down, down, down) });
    expect(await waitForVideo(asset({ status: "pending" }), {}, confirming)).toEqual(unconfirmed);
    expect(confirming.confirm).toHaveBeenCalledTimes(3);
    expect(confirming.remove).not.toHaveBeenCalled();

    const seen = deps({ confirm: answers(asset()), read: answers(down, down, down) });
    expect(await waitForVideo(asset({ status: "pending" }), {}, seen)).toEqual(processing);

    expect(isNotReady(processing)).toBe(true);
    expect(isNotReady(unconfirmed)).toBe(true);
    expect(isNotReady({ refused: "No room", code: "conflict" })).toBe(false);
    expect(isNotReady({ refused: "No room" })).toBe(false);
  });

  it("lets the redirect of a signed-out author through", async () => {
    let toLogin: unknown;
    try {
      redirect("/login");
    } catch (err) {
      toLogin = err;
    }
    const d = deps({ confirm: answers(toLogin as Error) });
    await expect(waitForVideo(asset({ status: "pending" }), {}, d)).rejects.toBe(toLogin);
  });

  it.each([
    [403, "You no longer have access to this file."],
    [404, "This file is no longer in the library."],
  ])("ends at once on a %i", async (status, refused) => {
    const answer = { refused: "Raw words", status };

    const reading = deps({ read: answers(answer) });
    expect(await waitForVideo(asset(), {}, reading)).toEqual({ refused });

    const confirming = deps({ confirm: answers(answer) });
    expect(await waitForVideo(asset({ status: "pending" }), {}, confirming)).toEqual({ refused });
    expect(confirming.sleep).not.toHaveBeenCalled();
  });
});
