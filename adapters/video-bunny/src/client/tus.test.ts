import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { upload, type UploadTicket } from "./index.js";

vi.mock("tus-js-client", () =>
  vi.importActual<typeof import("tus-js-client")>("tus-js-client/lib.es5/browser/index.js"),
);

interface Sent {
  method: string;
  url: string;
  headers: Record<string, string>;
  size: number;
}

type Host = (sent: Sent, xhr: StubXhr) => void;

class StubXhr {
  upload: {
    onprogress: ((event: { lengthComputable: boolean; loaded: number }) => void) | null;
  } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  status = 0;
  responseText = "";
  private method = "";
  private url = "";
  private headers: Record<string, string> = {};
  private received: Record<string, string> = {};
  private aborted = false;

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }

  getResponseHeader(name: string) {
    return this.received[name] ?? null;
  }

  send(body: Blob | null) {
    const { method, url, headers } = this;
    const sent = { method, url, headers, size: body?.size ?? 0 };
    requests.push(sent);
    queueMicrotask(() => {
      if (!this.aborted) {
        host(sent, this);
      }
    });
  }

  abort() {
    this.aborted = true;
  }

  leave(bytes: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded: bytes });
  }

  answer(status: number, headers: Record<string, string> = {}, text = "") {
    this.status = status;
    this.received = headers;
    this.responseText = text;
    this.onload?.();
  }

  cut() {
    this.onerror?.(new Event("error"));
  }
}

const SIZE = 40;
const file = new Blob([new Uint8Array(SIZE)], { type: "video/mp4" });

let requests: Sent[];
let stored: number;
let host: Host;
let browser: { onLine: boolean };
let listeners: Map<() => void, { once?: boolean } | undefined>;

const steps = () =>
  requests.map(({ method, headers }) =>
    method === "PATCH" ? `PATCH ${headers["Upload-Offset"]}` : method,
  );

const cutAt =
  (offset: number, times: number): Host =>
  (sent, xhr) => {
    if (times > 0 && sent.headers["Upload-Offset"] === String(offset)) {
      times -= 1;
      stored += 8;
      xhr.cut();
      return;
    }
    accept(sent, xhr);
  };

const comeOnline = () => {
  browser.onLine = true;
  for (const [listener, options] of [...listeners]) {
    if (options?.once) {
      listeners.delete(listener);
    }
    listener();
  }
};

const paused = () => vi.waitFor(() => expect(listeners.size).toBe(1));

const settle = async (result: Promise<void>) => {
  let settled = false;
  const outcome = result.then(
    () => undefined,
    (error: unknown) => error,
  );
  void outcome.then(() => (settled = true));
  while (!settled) {
    await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(1000);
  }
  return outcome;
};

const fakeRetryDelays = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

beforeEach(() => {
  requests = [];
  stored = 0;
  host = accept;
  browser = { onLine: true };
  listeners = new Map();
  vi.stubGlobal("XMLHttpRequest", StubXhr);
  vi.stubGlobal("navigator", browser);
  vi.stubGlobal(
    "addEventListener",
    (type: string, listener: () => void, options?: { once?: boolean }) => {
      if (type === "online") {
        listeners.set(listener, options);
      }
    },
  );
  vi.stubGlobal("removeEventListener", (_type: string, listener: () => void) => {
    listeners.delete(listener);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const accept: Host = (sent, xhr) => {
  if (sent.method === "POST") {
    stored = 0;
    xhr.answer(201, { Location: "/tusupload/abc" });
    return;
  }
  if (sent.method === "HEAD") {
    xhr.answer(200, { "Upload-Offset": String(stored), "Upload-Length": String(SIZE) });
    return;
  }
  xhr.leave(sent.size);
  stored += sent.size;
  xhr.answer(204, { "Upload-Offset": String(stored) });
};

const ticket = {
  protocol: "tus",
  uploadUrl: "https://video.test/tusupload",
  create: true,
  headers: { AuthorizationSignature: "sig", VideoId: "g1" },
  metadata: { filetype: "video/mp4", title: "org_1/asset_1" },
  chunkSize: 16,
} satisfies UploadTicket;

describe("upload to Bunny Stream on the real tus-js-client", () => {
  it("creates the upload, then sends the chunks in order with the ticket's headers", async () => {
    const onProgress = vi.fn();

    await upload(file, ticket, { onProgress });

    expect(steps()).toEqual(["POST", "PATCH 0", "PATCH 16", "PATCH 32"]);
    expect(requests.map(({ size }) => size)).toEqual([0, 16, 16, 8]);
    expect(requests.map(({ url }) => url)).toEqual([
      ticket.uploadUrl,
      ...Array.from({ length: 3 }, () => "https://video.test/tusupload/abc"),
    ]);
    expect(requests[0]?.headers).toMatchObject({
      "Upload-Length": "40",
      "Upload-Metadata": `filetype ${btoa("video/mp4")},title ${btoa("org_1/asset_1")}`,
    });
    for (const { headers } of requests) {
      expect(headers).toMatchObject(ticket.headers);
    }
    expect(onProgress.mock.calls).toEqual([[0.4], [0.8], [1]]);
  });

  it("sends the file in one piece when the ticket has no chunk size", async () => {
    const onProgress = vi.fn();

    await upload(file, { ...ticket, chunkSize: null }, { onProgress });

    expect(steps()).toEqual(["POST", "PATCH 0"]);
    expect(requests[1]?.size).toBe(SIZE);
    expect(onProgress.mock.calls).toEqual([[1]]);
  });

  it("creates the upload once the browser is back online when the creation failed", async () => {
    host = (_sent, xhr) => xhr.cut();
    browser.onLine = false;
    const done = upload(file, ticket);
    await paused();

    host = accept;
    comeOnline();
    await done;

    expect(steps()).toEqual(["POST", "POST", "PATCH 0", "PATCH 16", "PATCH 32"]);
    expect(listeners.size).toBe(0);
  });

  it("goes on from the host's offset after a cut while online", async () => {
    host = cutAt(16, 1);
    const onProgress = vi.fn();

    await upload(file, ticket, { onProgress });

    expect(steps()).toEqual(["POST", "PATCH 0", "PATCH 16", "HEAD", "PATCH 24"]);
    expect(requests.at(-1)?.size).toBe(16);
    expect(onProgress.mock.calls).toEqual([[0.4], [0.6], [1]]);
    expect(listeners.size).toBe(0);
  });

  it("waits for the browser to come back online, then goes on from the host's offset", async () => {
    fakeRetryDelays();
    host = cutAt(16, 1);
    browser.onLine = false;
    const done = upload(file, ticket);
    await paused();

    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(steps()).toEqual(["POST", "PATCH 0", "PATCH 16"]);

    comeOnline();
    await done;

    expect(steps()).toEqual(["POST", "PATCH 0", "PATCH 16", "HEAD", "PATCH 24"]);
    expect(requests.at(-1)?.size).toBe(16);
    expect(stored).toBe(SIZE);
    expect(listeners.size).toBe(0);
  });

  it("counts only the failures while online", async () => {
    fakeRetryDelays();
    host = (_sent, xhr) => xhr.cut();
    browser.onLine = false;
    const done = upload(file, ticket);
    done.catch(() => {});
    for (let outage = 1; outage <= 7; outage += 1) {
      await paused();
      expect(requests).toHaveLength(outage);
      if (outage < 7) {
        comeOnline();
        browser.onLine = false;
      }
    }
    comeOnline();

    expect(await settle(done)).toMatchObject({ code: "upload_interrupted" });
    expect(requests).toHaveLength(7 + 6);
    expect(listeners.size).toBe(0);
  });

  it("stops waiting when the signal aborts, and sends nothing after it", async () => {
    host = cutAt(16, 1);
    browser.onLine = false;
    const controller = new AbortController();
    const reason = new Error("cancelled");
    const done = upload(file, ticket, { signal: controller.signal });
    done.catch(() => {});
    await paused();
    const before = requests.length;

    controller.abort(reason);

    await expect(done).rejects.toBe(reason);
    expect(listeners.size).toBe(0);
    comeOnline();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requests).toHaveLength(before);
  });

  it("rejects as interrupted, with the library's error, when no answer comes", async () => {
    fakeRetryDelays();
    host = (_sent, xhr) => xhr.cut();

    const error = await settle(upload(file, ticket));

    expect(error).toMatchObject({
      code: "upload_interrupted",
      message: "The upload to Bunny Stream was interrupted",
      cause: expect.objectContaining({ originalResponse: null }) as Error,
    });
    expect(error).not.toHaveProperty("status");
    expect(requests).toHaveLength(6);
  });

  it("rejects as interrupted when a 2xx answer hides the offset", async () => {
    fakeRetryDelays();
    host = (sent, xhr) =>
      sent.method === "POST" ? accept(sent, xhr) : xhr.answer(200, {}, "fine");

    const error = await settle(upload(file, ticket));

    expect(error).toMatchObject({
      code: "upload_interrupted",
      message: "Bunny Stream gave an answer the upload cannot use (200)",
      cause: expect.objectContaining({
        message: expect.stringContaining("tus: invalid or missing offset value") as string,
      }) as Error,
    });
    expect(error).not.toHaveProperty("status");
    expect(steps()).toEqual(["POST", "PATCH 0", "HEAD", "HEAD", "HEAD", "HEAD", "HEAD"]);
  });

  it("finishes an empty file with no bytes sent", async () => {
    const onProgress = vi.fn();

    await upload(new Blob([]), ticket, { onProgress });

    expect(steps()).toEqual(["POST"]);
    expect(onProgress.mock.calls).toEqual([[1]]);
  });

  it.each([true, false])("rejects a 403 at once, online: %s", async (onLine) => {
    browser.onLine = onLine;
    host = (_sent, xhr) => xhr.answer(403, {}, "expired");

    await expect(upload(file, ticket)).rejects.toMatchObject({
      code: "upload_refused",
      status: 403,
      message: "Bunny Stream refused the upload (403)",
    });
    expect(requests).toHaveLength(1);
    expect(listeners.size).toBe(0);
  });

  it("rejects with the status of a host that keeps failing", async () => {
    fakeRetryDelays();
    host = (_sent, xhr) => xhr.answer(503, {}, "busy");

    expect(await settle(upload(file, ticket))).toMatchObject({
      code: "upload_refused",
      status: 503,
      message: "Bunny Stream refused the upload (503)",
    });
    expect(requests).toHaveLength(6);
  });

  it("goes on when onProgress throws", async () => {
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const error = new Error("callback");

    await upload(file, ticket, {
      onProgress: () => {
        throw error;
      },
    });

    expect(stored).toBe(SIZE);
    expect(report.mock.calls).toEqual([[error], [error], [error]]);
  });

  describe("with secrets in the ticket", () => {
    const secret = {
      protocol: "tus",
      uploadUrl: "https://upload.test/s3cr3t-path/abc?sig=s3cr3t-query",
      create: true,
      headers: { Authorization: "s3cr3t-header" },
      metadata: { title: "s3cr3t-metadata" },
      chunkSize: 16,
    } satisfies UploadTicket;
    const echo = `no: ${JSON.stringify(secret)}`;

    it.each<[string, string, Host]>([
      ["a refusal", "upload_refused", (_sent, xhr) => xhr.answer(403, {}, echo)],
      ["a host that keeps failing", "upload_refused", (_sent, xhr) => xhr.answer(503, {}, echo)],
      ["a lost connection", "upload_interrupted", (_sent, xhr) => xhr.cut()],
      ["an unreadable answer", "upload_interrupted", (_sent, xhr) => xhr.answer(200, {}, echo)],
    ])("leaves them out of the message and in the cause after %s", async (_name, code, act) => {
      fakeRetryDelays();
      host = act;

      const error = (await settle(upload(file, secret))) as Error;

      expect(error).toMatchObject({ code });
      expect(error.message).not.toContain("s3cr3t");
      expect((error.cause as Error).message).toContain("s3cr3t-path");
      expect((error.cause as Error).message).toContain("s3cr3t-query");
    });

    it.each<[string, UploadTicket]>([
      ["another protocol", { ...secret, protocol: "put" }],
      ["another tus mode", { ...secret, create: false }],
    ])("leaves them out of the message for a ticket of %s", async (_name, wrong) => {
      const error = (await upload(file, wrong).catch((cause: unknown) => cause)) as Error;

      expect(error).toMatchObject({ code: "upload_unsupported" });
      expect(error.message).not.toContain("s3cr3t");
      expect(requests).toHaveLength(0);
    });
  });
});
