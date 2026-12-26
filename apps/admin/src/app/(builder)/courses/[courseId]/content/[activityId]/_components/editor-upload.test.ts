import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UploadNotReadyError } from "@headless-lms/editor";

import { waitUntilTaken, type SendFile } from "@/app/(dashboard)/media/upload-to-storage";

import { uploadEditorFile } from "./editor-upload";

vi.mock("next/navigation", () => ({ unstable_rethrow: () => undefined }));
vi.mock("@/app/(dashboard)/media/upload-to-storage", () => ({
  waitUntilTaken: vi.fn(),
}));

const file = new File([new Uint8Array(4)], "clip.mp4", { type: "video/mp4" });
const pending = { id: "ast_1", status: "pending" };
const ready = {
  id: "ast_1",
  status: "ready",
  url: "https://play.test/m.m3u8",
  delivery: "hls",
  processingPercent: null,
  failureReason: null,
};
const processing = {
  ...ready,
  status: "processing",
  url: null,
  delivery: null,
  processingPercent: 12,
};

const send = vi.fn<SendFile>();
const wait = vi.mocked(waitUntilTaken);

beforeEach(() => {
  send.mockReset().mockResolvedValue(pending as never);
  wait.mockReset().mockResolvedValue(ready as never);
});

describe("uploadEditorFile", () => {
  it.each([
    ["file", true],
    ["video", false],
    ["image", false],
    ["audio", false],
  ] as const)("sends a %s block's file with asFile %s", async (kind, asFile) => {
    await uploadEditorFile("crs_1", file, { send, kind });
    expect(send.mock.calls[0]![1]).toMatchObject({ contentId: "crs_1", asFile });
  });

  it("gives the editor the link and the delivery of the ready asset", async () => {
    expect(await uploadEditorFile("crs_1", file, { send, kind: "video" })).toEqual({
      id: "ast_1",
      name: "clip.mp4",
      size: 4,
      type: "video/mp4",
      status: "ready",
      url: "https://play.test/m.m3u8",
      delivery: "hls",
      percent: null,
      reason: null,
    });
  });

  it("gives the editor the id of a video that is still processing, without a link", async () => {
    wait.mockResolvedValue(processing as never);
    expect(await uploadEditorFile("crs_1", file, { send, kind: "video" })).toMatchObject({
      id: "ast_1",
      status: "processing",
      url: null,
      delivery: null,
      percent: 12,
    });
  });

  it("reports uploading before it sends", async () => {
    const onStage = vi.fn();
    send.mockImplementation(async () => {
      expect(onStage.mock.calls).toEqual([["uploading"]]);
      return pending as never;
    });

    await uploadEditorFile("crs_1", file, { send, kind: "video", onStage });

    expect(wait.mock.calls[0]![0]).toBe(pending);
  });

  it("stops the send on the editor's signal, and rejects with its reason", async () => {
    const block = new AbortController();
    const reason = new Error("block deleted");
    const stopped = async () => {
      block.abort(reason);
      throw reason;
    };
    const options = { send, kind: "video", signal: block.signal } as const;

    send.mockImplementation(async (_, given) => {
      expect(given?.signal).toBe(block.signal);
      return stopped();
    });
    await expect(uploadEditorFile("crs_1", file, options)).rejects.toBe(reason);
  });

  it.each(["signal", "leaveSignal"] as const)("ends the wait on the %s", async (name) => {
    const stop = new AbortController();
    let waited: AbortSignal | undefined;
    wait.mockImplementation(async (_, options) => {
      waited = options?.signal;
      return ready as never;
    });
    await uploadEditorFile("crs_1", file, { send, kind: "video", [name]: stop.signal });
    expect(waited?.aborted).toBe(false);
    stop.abort();
    expect(waited?.aborted).toBe(true);
  });

  it("waits in a browser without AbortSignal.any", async () => {
    const { any } = AbortSignal;
    Object.assign(AbortSignal, { any: undefined });
    try {
      const { signal } = new AbortController();
      const sent = uploadEditorFile("crs_1", file, { send, kind: "video", signal });
      await expect(sent).resolves.toMatchObject({ id: "ast_1" });
    } finally {
      Object.assign(AbortSignal, { any });
    }
  });

  it("keeps sending when only the page was left, and then says nothing to it", async () => {
    const page = new AbortController();
    wait.mockImplementation(async () => {
      page.abort();
      throw page.signal.reason;
    });
    const settled = vi.fn();
    void uploadEditorFile("crs_1", file, { send, kind: "video", leaveSignal: page.signal }).then(
      settled,
      settled,
    );
    await vi.waitFor(() => expect(wait).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(send.mock.calls[0]![1]?.signal).toBeUndefined();
    expect(settled).not.toHaveBeenCalled();
  });

  it("rejects with the reason of a refused upload and does not wait", async () => {
    send.mockResolvedValue({ refused: "No room" });
    await expect(uploadEditorFile("crs_1", file, { send, kind: "video" })).rejects.toThrow(
      "No room",
    );
    expect(wait).not.toHaveBeenCalled();
  });

  it.each([
    ["upload_processing", "The video is in the library and still processing."],
    ["upload_unconfirmed", "The file was sent, but could not be confirmed yet."],
  ] as const)("carries the contract's %s code", async (code, refused) => {
    const rejection = { message: refused, code } satisfies Partial<UploadNotReadyError>;

    wait.mockResolvedValue({ refused, code });
    await expect(uploadEditorFile("crs_1", file, { send, kind: "video" })).rejects.toMatchObject(
      rejection,
    );

    send.mockResolvedValue({ refused, code });
    await expect(uploadEditorFile("crs_1", file, { send, kind: "image" })).rejects.toMatchObject(
      rejection,
    );
  });

  it("gives the editor no code from the API", async () => {
    send.mockResolvedValue({ refused: "Taken", code: "conflict", status: 409 });
    const rejection = await uploadEditorFile("crs_1", file, { send, kind: "video" }).catch(
      (err: unknown) => err,
    );
    expect(rejection).toBeInstanceOf(Error);
    expect(rejection).not.toHaveProperty("code");
  });

  it("rejects when the ready asset has no link", async () => {
    wait.mockResolvedValue({ ...ready, url: null } as never);
    await expect(uploadEditorFile("crs_1", file, { send, kind: "video" })).rejects.toThrow(
      "clip.mp4 is in the library, but it can't be opened right now",
    );
  });
});
