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
  if (sent.method === "HEAD") {
    xhr.answer(200, { "Upload-Offset": String(stored), "Upload-Length": String(SIZE) });
    return;
  }
  xhr.leave(sent.size);
  stored += sent.size;
  xhr.answer(204, { "Upload-Offset": String(stored) });
};

const ticket: UploadTicket = {
  protocol: "tus",
  uploadUrl: "https://upload.test/tus/uid_1",
  create: false,
  headers: {},
  metadata: {},
  chunkSize: 16,
};

describe("upload to Cloudflare Stream on the real tus-js-client", () => {
  it("asks for the offset, then sends the chunks in order", async () => {
    const onProgress = vi.fn();

    await upload(file, ticket, { onProgress });

    expect(steps()).toEqual(["HEAD", "PATCH 0", "PATCH 16", "PATCH 32"]);
    expect(requests.map(({ size }) => size)).toEqual([0, 16, 16, 8]);
    expect(new Set(requests.map(({ url }) => url))).toEqual(new Set([ticket.uploadUrl]));
    expect(onProgress.mock.calls).toEqual([[0.4], [0.8], [1]]);
  });

  it("goes on from the host's offset after a cut while online", async () => {
    host = cutAt(16, 1);
    const onProgress = vi.fn();

    await upload(file, ticket, { onProgress });

    expect(steps()).toEqual(["HEAD", "PATCH 0", "PATCH 16", "HEAD", "PATCH 16", "PATCH 32"]);
    expect(onProgress.mock.calls).toEqual([[0.4], [0.8], [1]]);
    expect(listeners.size).toBe(0);
  });

  it("waits for the browser to come back online, then goes on from the host's offset", async () => {
    fakeRetryDelays();
    host = cutAt(16, 1);
    browser.onLine = false;
    const done = upload(file, ticket);
    await paused();

    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(steps()).toEqual(["HEAD", "PATCH 0", "PATCH 16"]);

    comeOnline();
    await done;

    expect(steps()).toEqual(["HEAD", "PATCH 0", "PATCH 16", "HEAD", "PATCH 16", "PATCH 32"]);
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
      message: expect.stringContaining("tus: failed to resume upload") as string,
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
      message: expect.stringContaining("tus: invalid or missing offset value") as string,
    });
    expect(error).not.toHaveProperty("status");
    expect(steps()).toEqual(["HEAD", "HEAD", "HEAD", "HEAD", "HEAD", "HEAD"]);
  });

  it("finishes an empty file with no bytes sent", async () => {
    host = (_sent, xhr) => xhr.answer(200, { "Upload-Offset": "0", "Upload-Length": "0" });
    const onProgress = vi.fn();

    await upload(new Blob([]), ticket, { onProgress });

    expect(steps()).toEqual(["HEAD"]);
    expect(onProgress.mock.calls).toEqual([[1]]);
  });

  it.each([true, false])("rejects a 403 at once, online: %s", async (onLine) => {
    browser.onLine = onLine;
    host = (_sent, xhr) => xhr.answer(403, {}, "expired");

    await expect(upload(file, ticket)).rejects.toMatchObject({
      code: "upload_refused",
      status: 403,
      message: "Cloudflare Stream refused the upload (403): expired",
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
      message: "Cloudflare Stream refused the upload (503): busy",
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
});
