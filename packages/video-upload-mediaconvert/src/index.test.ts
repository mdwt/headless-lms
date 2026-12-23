import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { upload, type UploadTicket } from "./index";

class FakeXhr {
  static instances: FakeXhr[] = [];
  upload: { onprogress: ((event: { loaded: number; total: number }) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  responseText = "";
  open = vi.fn();
  setRequestHeader = vi.fn();
  send = vi.fn();
  abort = vi.fn(() => this.onabort?.());

  constructor() {
    FakeXhr.instances.push(this);
  }

  answer(status: number, responseText = "") {
    this.status = status;
    this.responseText = responseText;
    this.onload?.();
  }
}

const file = new Blob([new Uint8Array(40)], { type: "video/mp4" });
const ticket: UploadTicket = {
  protocol: "put",
  uploadUrl: "https://bucket.test/key?sig",
  headers: { "Content-Type": "video/mp4" },
};

const sent = () => {
  const xhr = FakeXhr.instances[0];
  if (!xhr) {
    throw new Error("no request was made");
  }
  return xhr;
};

beforeEach(() => {
  FakeXhr.instances = [];
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("upload to AWS MediaConvert", () => {
  it("sends the file with one PUT and the ticket's headers", async () => {
    const done = upload(file, ticket);
    sent().answer(200);
    await done;

    expect(FakeXhr.instances).toHaveLength(1);
    expect(sent().open).toHaveBeenCalledWith("PUT", ticket.uploadUrl);
    expect(sent().setRequestHeader.mock.calls).toEqual([["Content-Type", "video/mp4"]]);
    expect(sent().send).toHaveBeenCalledTimes(1);
    expect(sent().send.mock.calls[0]?.[0]).toBe(file);
  });

  it("reports progress as a fraction", async () => {
    const onProgress = vi.fn();

    const done = upload(file, ticket, { onProgress });
    sent().upload.onprogress?.({ loaded: 20, total: 40 });
    expect(onProgress.mock.calls).toEqual([[0.5]]);
    sent().answer(200);
    await done;

    expect(onProgress.mock.calls).toEqual([[0.5], [1]]);
  });

  it("never reports a fraction that falls or repeats", async () => {
    const onProgress = vi.fn();

    const done = upload(file, ticket, { onProgress });
    sent().upload.onprogress?.({ loaded: 30, total: 40 });
    sent().upload.onprogress?.({ loaded: 10, total: 40 });
    sent().upload.onprogress?.({ loaded: 40, total: 40 });
    sent().answer(200);
    await done;

    expect(onProgress.mock.calls).toEqual([[0.75], [1]]);
  });

  it("rejects with the status and the message of a refused upload", async () => {
    const done = upload(file, ticket);
    sent().answer(403, "SignatureDoesNotMatch");

    await expect(done).rejects.toThrow(
      "AWS MediaConvert refused the upload (403): SignatureDoesNotMatch",
    );
  });

  it("rejects when the connection fails", async () => {
    const done = upload(file, ticket);
    sent().onerror?.();

    await expect(done).rejects.toThrow("The upload to AWS MediaConvert lost its connection");
  });

  it("stops when the signal aborts", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled");

    const done = upload(file, ticket, { signal: controller.signal });
    controller.abort(reason);

    await expect(done).rejects.toBe(reason);
    expect(sent().abort).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when the signal is already aborted", async () => {
    const reason = new Error("cancelled");

    await expect(upload(file, ticket, { signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
    expect(FakeXhr.instances).toHaveLength(0);
  });

  it("refuses a ticket of another protocol", async () => {
    const other: UploadTicket = {
      protocol: "chunked-put",
      uploadUrl: "https://bucket.test/key",
      chunkSize: 16,
    };

    await expect(upload(file, other)).rejects.toThrow(
      `@headless-lms/video-upload-mediaconvert uploads with "put" and was given a "chunked-put" ticket: the frontend and the deployment's VIDEO_HOST do not match`,
    );
    expect(FakeXhr.instances).toHaveLength(0);
  });
});
