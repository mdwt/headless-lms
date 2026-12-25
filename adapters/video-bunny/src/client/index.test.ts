import { beforeEach, describe, expect, it, vi } from "vitest";
import { upload, type UploadTicket } from "./index.js";

const { FakeUpload } = vi.hoisted(() => {
  class FakeUpload {
    static instances: FakeUpload[] = [];
    start = vi.fn();
    abort = vi.fn(async () => {});

    constructor(
      readonly file: Blob,
      readonly options: import("tus-js-client").Upload["options"],
    ) {
      FakeUpload.instances.push(this);
    }
  }
  return { FakeUpload };
});

vi.mock("tus-js-client", () => ({ Upload: FakeUpload }));

const ticket = {
  protocol: "tus",
  uploadUrl: "https://video.bunnycdn.com/tusupload",
  create: true,
  headers: {
    AuthorizationSignature: "sig",
    AuthorizationExpire: "1798070400",
    VideoId: "g1",
    LibraryId: "1234",
  },
  metadata: { filetype: "video/mp4", title: "org_1/asset_1", collection: "c1" },
  chunkSize: null,
} satisfies UploadTicket;

const file = new Blob(["video"], { type: "video/mp4" });

async function begin(opts?: Parameters<typeof upload>[2]) {
  const done = upload(file, ticket, opts);
  done.catch(() => {});
  await vi.waitFor(() => expect(FakeUpload.instances).toHaveLength(1));
  const fake = FakeUpload.instances[0]!;
  return { done, fake, options: fake.options };
}

function succeed(options: InstanceType<typeof FakeUpload>["options"]) {
  options.onSuccess!({ lastResponse: {} as never });
}

beforeEach(() => {
  FakeUpload.instances = [];
  vi.unstubAllGlobals();
});

describe("upload to Bunny Stream", () => {
  it("creates the upload at the endpoint with the ticket's metadata", async () => {
    const { fake, options } = await begin();

    expect(fake.file).toBe(file);
    expect(options.endpoint).toBe(ticket.uploadUrl);
    expect(options.uploadUrl).toBeUndefined();
    expect(options.metadata).toEqual(ticket.metadata);
    expect(fake.start).toHaveBeenCalledOnce();
  });

  it("sends the ticket's headers on every request", async () => {
    const { options } = await begin();

    expect(options.headers).toEqual(ticket.headers);
  });

  it("leaves the chunk size to the library when the ticket has none", async () => {
    const { options } = await begin();

    expect(options).not.toHaveProperty("chunkSize");
  });

  it("uses the chunk size of a ticket that has one", async () => {
    void upload(file, { ...ticket, chunkSize: 5242880 });
    await vi.waitFor(() => expect(FakeUpload.instances).toHaveLength(1));

    expect(FakeUpload.instances[0]!.options.chunkSize).toBe(5242880);
  });

  it("stores no fingerprint of the file", async () => {
    const { options } = await begin();

    expect(options.storeFingerprintForResuming).toBe(false);
  });

  it("retries a dropped connection", async () => {
    const { options } = await begin();

    expect(options.retryDelays).toEqual([0, 1000, 3000, 5000, 10000]);
  });

  it("reports progress as a fraction", async () => {
    const onProgress = vi.fn();
    const { done, options } = await begin({ onProgress });

    options.onProgress!(26214400, 52428800);
    expect(onProgress).toHaveBeenLastCalledWith(0.5);

    succeed(options);
    await expect(done).resolves.toBeUndefined();
    expect(onProgress).toHaveBeenLastCalledWith(1);
  });

  it("reports only progress that rises", async () => {
    const onProgress = vi.fn();
    const { options } = await begin({ onProgress });

    options.onProgress!(30, 100);
    options.onProgress!(10, 100);
    options.onProgress!(40, 100);
    options.onProgress!(40, 100);

    expect(onProgress.mock.calls).toEqual([[0.3], [0.4]]);
  });

  it("reports 1 only once the upload has succeeded", async () => {
    const onProgress = vi.fn();
    const { done, options } = await begin({ onProgress });

    options.onProgress!(100, 100);
    expect(onProgress).not.toHaveBeenCalled();

    succeed(options);
    await done;
    expect(onProgress.mock.calls).toEqual([[1]]);
  });

  it("stops when the signal aborts", async () => {
    const controller = new AbortController();
    const { done, fake } = await begin({ signal: controller.signal });
    const reason = new Error("cancelled");

    controller.abort(reason);

    await expect(done).rejects.toBe(reason);
    expect(fake.abort).toHaveBeenCalledOnce();
  });

  it("sends nothing when the signal has already aborted", async () => {
    const reason = new Error("cancelled");

    await expect(upload(file, ticket, { signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
    expect(FakeUpload.instances).toHaveLength(0);
  });

  it("sends nothing when the signal aborts before the upload is built", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled");
    const done = upload(file, ticket, { signal: controller.signal });

    controller.abort(reason);

    await expect(done).rejects.toBe(reason);
    expect(FakeUpload.instances).toHaveLength(0);
  });

  it("reports a finished upload as a success when onProgress throws on the last call", async () => {
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const error = new Error("callback");
    const { done, options } = await begin({
      onProgress: () => {
        throw error;
      },
    });

    succeed(options);

    await expect(done).resolves.toBeUndefined();
    expect(report).toHaveBeenCalledWith(error);
  });

  it("goes on uploading when onProgress throws", async () => {
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const error = new Error("callback");
    const onProgress = vi.fn(() => {
      throw error;
    });
    const { done, fake, options } = await begin({ onProgress });

    expect(() => options.onProgress!(30, 100)).not.toThrow();

    expect(report).toHaveBeenCalledWith(error);
    expect(fake.abort).not.toHaveBeenCalled();
    succeed(options);
    await expect(done).resolves.toBeUndefined();
  });

  it("sends no request once the signal has aborted", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled");
    const { options } = await begin({ signal: controller.signal });

    expect(() => options.onBeforeRequest!({} as never)).not.toThrow();
    controller.abort(reason);

    expect(() => options.onBeforeRequest!({} as never)).toThrow(reason);
  });

  it("rejects with the status and the message of a refused upload", async () => {
    const { done, options } = await begin();

    options.onError!(
      Object.assign(new Error("tus: unexpected response"), {
        originalResponse: { getStatus: () => 403, getBody: () => "expired" },
      }) as never,
    );

    await expect(done).rejects.toMatchObject({
      code: "upload_refused",
      status: 403,
      message: "Bunny Stream refused the upload (403)",
    });
  });

  it("rejects with the library's error when the endpoint gave no answer", async () => {
    const { done, options } = await begin();
    const error = Object.assign(new Error("tus: failed to upload chunk"), {
      originalResponse: null,
    });

    options.onError!(error);

    await expect(done).rejects.toMatchObject({
      code: "upload_interrupted",
      message: "The upload to Bunny Stream was interrupted",
      cause: error,
    });
  });

  it("rejects as interrupted when the library cannot be loaded", async () => {
    vi.resetModules();
    vi.doMock("tus-js-client", () => {
      throw new Error("chunk load failed");
    });
    const fresh = await import("./index.js");

    await expect(fresh.upload(file, ticket)).rejects.toMatchObject({
      code: "upload_interrupted",
      message: "The upload to Bunny Stream was interrupted",
      cause: expect.any(Error) as Error,
    });
    vi.doMock("tus-js-client", () => ({ Upload: FakeUpload }));
    vi.resetModules();
  });

  it("rejects with the signal's reason when it aborts and the library then fails to load", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled");
    vi.resetModules();
    vi.doMock("tus-js-client", () => {
      controller.abort(reason);
      throw new Error("chunk load failed");
    });
    const fresh = await import("./index.js");

    await expect(fresh.upload(file, ticket, { signal: controller.signal })).rejects.toBe(reason);
    vi.doMock("tus-js-client", () => ({ Upload: FakeUpload }));
    vi.resetModules();
  });

  it("refuses a ticket of another protocol", async () => {
    const other: UploadTicket = {
      protocol: "put",
      uploadUrl: "https://upload.test/put",
      headers: {},
    };

    await expect(upload(file, other)).rejects.toMatchObject({
      code: "upload_unsupported",
      message:
        '@headless-lms/adapter-video-bunny/client uploads with "tus" and was given a "put" ticket: the frontend and the deployment\'s VIDEO_HOST do not match',
    });
    expect(FakeUpload.instances).toHaveLength(0);
  });

  it("refuses a ticket that names an existing upload", async () => {
    await expect(upload(file, { ...ticket, create: false })).rejects.toMatchObject({
      code: "upload_unsupported",
      message:
        '@headless-lms/adapter-video-bunny/client has the browser create a "tus" upload and was given a "tus" ticket for an upload the server created: the frontend and the deployment\'s VIDEO_HOST do not match',
    });
    expect(FakeUpload.instances).toHaveLength(0);
  });
});
