import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { upload, type UploadTicket } from "./index";

class FakeXhr {
  static instances: FakeXhr[] = [];
  upload: { onprogress: ((event: { loaded: number; total: number }) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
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

  it("reports only fractions that rise, and 1 only once the file is stored", async () => {
    const onProgress = vi.fn();

    const done = upload(file, ticket, { onProgress });
    sent().upload.onprogress?.({ loaded: 30, total: 40 });
    sent().upload.onprogress?.({ loaded: 10, total: 40 });
    sent().upload.onprogress?.({ loaded: 40, total: 40 });
    expect(onProgress.mock.calls).toEqual([[0.75]]);
    sent().answer(200);
    await done;

    expect(onProgress.mock.calls).toEqual([[0.75], [1]]);
  });

  it("rejects with the status and the message of a refused upload", async () => {
    const done = upload(file, ticket);
    sent().answer(403, "SignatureDoesNotMatch");

    await expect(done).rejects.toMatchObject({
      code: "upload_refused",
      status: 403,
      message: "AWS MediaConvert refused the upload (403)",
    });
  });

  it("rejects when the connection fails", async () => {
    const done = upload(file, ticket);
    const lost = new Event("error");
    sent().onerror?.(lost);

    await expect(done).rejects.toMatchObject({
      code: "upload_interrupted",
      message: "The upload to AWS MediaConvert lost its connection",
      cause: lost,
    });
  });

  it("rejects as interrupted when the answer is neither a success nor a refusal", async () => {
    const done = upload(file, ticket);
    sent().answer(304);

    const error = await done.catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: "upload_interrupted",
      message: "AWS MediaConvert gave an answer the upload cannot use (304)",
    });
    expect(error).not.toHaveProperty("status");
  });

  it("finishes a stored file although onProgress throws", async () => {
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const error = new Error("callback");
    const done = upload(file, ticket, {
      onProgress: () => {
        throw error;
      },
    });

    expect(() => sent().upload.onprogress?.({ loaded: 20, total: 40 })).not.toThrow();
    sent().answer(200);

    await expect(done).resolves.toBeUndefined();
    expect(report.mock.calls).toEqual([[error], [error]]);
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

    await expect(upload(file, other)).rejects.toMatchObject({
      code: "upload_unsupported",
      message: `@headless-lms/adapter-video-mediaconvert/client uploads with "put" and was given a "chunked-put" ticket: the frontend and the deployment's VIDEO_HOST do not match`,
    });
    expect(FakeXhr.instances).toHaveLength(0);
  });

  describe("with secrets in the ticket", () => {
    const secret = {
      protocol: "put",
      uploadUrl: "https://bucket.test/s3cr3t-path/abc?sig=s3cr3t-query",
      headers: { Authorization: "s3cr3t-header" },
    } satisfies UploadTicket;
    const echo = `no: ${JSON.stringify(secret)}`;
    const failed = (done: Promise<void>) => done.catch((cause: unknown) => cause) as Promise<Error>;

    it.each([
      ["a refusal", "upload_refused", 403],
      ["an answer it cannot use", "upload_interrupted", 304],
    ])("leaves them out of the message and in the cause after %s", async (_name, code, status) => {
      const done = upload(file, secret);
      sent().answer(status, echo);

      const error = await failed(done);

      expect(error).toMatchObject({ code, cause: echo });
      expect(error.message).not.toContain("s3cr3t");
    });

    it("leaves them out of the message after a lost connection", async () => {
      const done = upload(file, secret);
      sent().onerror?.(new Event("error"));

      const error = await failed(done);

      expect(error).toMatchObject({ code: "upload_interrupted" });
      expect(error.message).not.toContain("s3cr3t");
    });

    it("leaves them out of the message when the request cannot be sent", async () => {
      const thrown = new Error(echo);
      vi.stubGlobal(
        "XMLHttpRequest",
        class extends FakeXhr {
          override setRequestHeader = vi.fn(() => {
            throw thrown;
          });
        },
      );

      const error = await failed(upload(file, secret));

      expect(error).toMatchObject({
        code: "upload_interrupted",
        message: "The upload to AWS MediaConvert could not be sent",
        cause: thrown,
      });
    });

    it("leaves them out of the message for a ticket of another protocol", async () => {
      const error = await failed(
        upload(file, { protocol: "chunked-put", uploadUrl: secret.uploadUrl, chunkSize: 16 }),
      );

      expect(error).toMatchObject({ code: "upload_unsupported" });
      expect(error.message).not.toContain("s3cr3t");
    });
  });
});
