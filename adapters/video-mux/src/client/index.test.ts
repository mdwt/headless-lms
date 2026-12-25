import {
  createServer,
  request,
  type ClientRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { upload, type UploadTicket } from "./index";

interface Seen {
  method: string;
  range: string;
  body: Buffer;
}

type Answer = (seen: Seen, res: ServerResponse, req: IncomingMessage) => boolean;

const bytes = Buffer.from(Array.from({ length: 40 }, (_, i) => i + 1));
const file = new Blob([bytes]);

let server: Server;
let url: string;
let requests: Seen[];
let stored: Buffer;
let answer: Answer;
let pieceSize: number;

class HttpXhr {
  upload: { onprogress: ((event: { loaded: number; total: number }) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  responseText = "";
  private method = "";
  private target = "";
  private headers: Record<string, string> = {};
  private received: IncomingHttpHeaders = {};
  private outgoing: ClientRequest | null = null;
  private aborted = false;

  open(method: string, target: string) {
    this.method = method;
    this.target = target;
  }

  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }

  getResponseHeader(name: string) {
    const value = this.received[name.toLowerCase()];
    return typeof value === "string" ? value : null;
  }

  send(body: Blob | null) {
    void this.transmit(body);
  }

  abort() {
    this.aborted = true;
    this.outgoing?.destroy();
    this.onabort?.();
  }

  private async transmit(body: Blob | null) {
    const data = body ? Buffer.from(await body.arrayBuffer()) : Buffer.alloc(0);
    if (this.aborted) {
      return;
    }
    const outgoing = request(this.target, {
      method: this.method,
      headers: { ...this.headers, "Content-Length": data.length },
    });
    this.outgoing = outgoing;
    const failed = () => {
      if (!this.aborted) {
        this.onerror?.();
      }
    };
    outgoing.on("error", failed);
    outgoing.on("response", (response) => {
      const parts: Buffer[] = [];
      response.on("data", (part: Buffer) => parts.push(part));
      response.on("error", failed);
      response.on("end", () => {
        this.status = response.statusCode ?? 0;
        this.received = response.headers;
        this.responseText = Buffer.concat(parts).toString();
        this.onload?.();
      });
    });
    const step = pieceSize || data.length;
    for (let sent = 0; sent < data.length; sent += step) {
      const piece = data.subarray(sent, sent + step);
      outgoing.write(piece);
      this.upload.onprogress?.({ loaded: sent + piece.length, total: data.length });
    }
    outgoing.end();
  }
}

const stubXhr = (
  outcome: (xhr: {
    status: number;
    responseText: string;
    onload: (() => void) | null;
    onerror: ((event: Event) => void) | null;
    getResponseHeader: (name: string) => string | null;
  }) => void,
) => {
  const send = vi.fn();
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      upload = {};
      status = 0;
      responseText = "";
      onload: (() => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      open() {}
      setRequestHeader() {}
      getResponseHeader: (name: string) => string | null = () => null;
      abort() {}
      send() {
        send();
        queueMicrotask(() => outcome(this));
      }
    },
  );
  return send;
};

const stubBrowser = (onLine: boolean) => {
  const browser = { onLine };
  const listeners = new Map<() => void, { once?: boolean } | undefined>();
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
  return {
    browser,
    listeners,
    paused: () => vi.waitFor(() => expect(listeners.size).toBe(1)),
    comeOnline: () => {
      browser.onLine = true;
      for (const [listener, options] of [...listeners]) {
        if (options?.once) {
          listeners.delete(listener);
        }
        listener();
      }
    },
  };
};

const settleWithTimers = async (result: Promise<unknown>) => {
  let settled = false;
  const tracked = result.finally(() => (settled = true));
  tracked.catch(() => {});
  while (!settled) {
    await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(1000);
  }
  return tracked;
};

const incomplete = (res: ServerResponse) => {
  res.statusCode = 308;
  if (stored.length > 0) {
    res.setHeader("Range", `bytes=0-${stored.length - 1}`);
  }
  res.end();
};

const accept: Answer = (seen, res) => {
  const chunk = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(seen.range);
  if (chunk && Number(chunk[1]) <= stored.length) {
    stored = Buffer.concat([stored.subarray(0, Number(chunk[1])), seen.body]);
  }
  if (stored.length === bytes.length) {
    res.end();
  } else {
    incomplete(res);
  }
  return true;
};

const hidden: Answer = (seen, res) => {
  const chunk = /^bytes (\d+)-/.exec(seen.range);
  if (chunk && Number(chunk[1]) <= stored.length) {
    stored = Buffer.concat([stored, seen.body.subarray(stored.length - Number(chunk[1]))]);
  }
  res.statusCode = stored.length === bytes.length ? 200 : 308;
  res.end();
  return true;
};

const once = (match: (seen: Seen) => boolean, act: Answer): Answer => {
  let done = false;
  return (seen, res, req) => {
    if (done || !match(seen)) {
      return false;
    }
    done = true;
    return act(seen, res, req);
  };
};

const isChunk = (first: number) => (seen: Seen) => seen.range.startsWith(`bytes ${first}-`);
const isStatus = (seen: Seen) => seen.range === "bytes */40";

const keep =
  (count: number, then: Answer): Answer =>
  (seen, res, req) => {
    stored = Buffer.concat([stored, seen.body.subarray(0, count)]);
    return then(seen, res, req);
  };

const partly: Answer = (_seen, res) => {
  incomplete(res);
  return true;
};

const forget: Answer = (_seen, res) => {
  stored = Buffer.alloc(0);
  incomplete(res);
  return true;
};

const drop: Answer = (_seen, _res, req) => {
  req.socket.destroy();
  return true;
};

const reply =
  (status: number, body = "", headers: Record<string, string> = {}): Answer =>
  (_seen, res) => {
    res.writeHead(status, headers);
    res.end(body);
    return true;
  };

const ticket = (): UploadTicket => ({ protocol: "chunked-put", uploadUrl: url, chunkSize: 16 });
const ranges = () => requests.map((r) => r.range);
const bodies = () => requests.map((r) => [...r.body]);
const slice = (first: number, end: number) => [...bytes.subarray(first, end)];
const tenths = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

beforeEach(async () => {
  requests = [];
  stored = Buffer.alloc(0);
  answer = () => false;
  pieceSize = 0;
  vi.stubGlobal("XMLHttpRequest", HttpXhr);
  server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (part: Buffer) => parts.push(part));
    req.on("end", () => {
      const seen = {
        method: req.method ?? "",
        range: req.headers["content-range"] ?? "",
        body: Buffer.concat(parts),
      };
      requests.push(seen);
      if (!answer(seen, res, req)) {
        accept(seen, res, req);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/upload`;
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

describe("upload to Mux", () => {
  it("sends the file in order, in chunks with Content-Range", async () => {
    await upload(file, ticket());

    expect(requests.map((r) => r.method)).toEqual(["PUT", "PUT", "PUT"]);
    expect(ranges()).toEqual(["bytes 0-15/40", "bytes 16-31/40", "bytes 32-39/40"]);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("reports progress after each chunk", async () => {
    const onProgress = vi.fn();

    await upload(file, ticket(), { onProgress });

    expect(onProgress.mock.calls).toEqual([[0.4], [0.8], [1]]);
  });

  it("asks where the upload stands after a failed chunk and resumes after the reported byte", async () => {
    answer = once(isChunk(16), keep(8, drop));

    await upload(file, ticket());

    expect(ranges()).toEqual(["bytes 0-15/40", "bytes 16-31/40", "bytes */40", "bytes 24-39/40"]);
    expect(requests[2]?.body.length).toBe(0);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("starts again from the first byte when no Range is reported", async () => {
    const failed = once(isChunk(16), reply(503));
    const forgotten = once(isStatus, forget);
    answer = (seen, res, req) => failed(seen, res, req) || forgotten(seen, res, req);
    const onProgress = vi.fn();

    await upload(file, ticket(), { onProgress });

    expect(ranges()).toEqual([
      "bytes 0-15/40",
      "bytes 16-31/40",
      "bytes */40",
      "bytes 0-15/40",
      "bytes 16-31/40",
      "bytes 32-39/40",
    ]);
    expect(onProgress.mock.calls).toEqual([[0.4], [0.8], [1]]);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("ends when the status answer says the upload is complete", async () => {
    answer = once(isChunk(32), (seen, res, req) => {
      stored = Buffer.concat([stored, seen.body]);
      return drop(seen, res, req);
    });
    const onProgress = vi.fn();

    await upload(file, ticket(), { onProgress });

    expect(ranges()).toEqual(["bytes 0-15/40", "bytes 16-31/40", "bytes 32-39/40", "bytes */40"]);
    expect(onProgress.mock.calls).toEqual([[0.4], [0.8], [1]]);
  });

  it("rejects with the status and the message of a refused chunk", async () => {
    answer = reply(403, "expired");

    await expect(upload(file, ticket())).rejects.toMatchObject({
      code: "upload_refused",
      status: 403,
      message: "Mux refused the upload (403)",
    });
    expect(requests).toHaveLength(1);
  });

  it("gives up after five failed attempts in a row", async () => {
    vi.useFakeTimers();
    const lost = new Event("error");
    const send = stubXhr((xhr) => xhr.onerror?.(lost));

    const result = expect(upload(file, ticket())).rejects.toMatchObject({
      code: "upload_interrupted",
      message: "The upload to Mux lost its connection",
      cause: lost,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(3000);
    expect(send).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(5000);
    await result;
    expect(send).toHaveBeenCalledTimes(5);
  });

  it("rejects with the last answer when the provider keeps failing", async () => {
    vi.useFakeTimers();
    const send = stubXhr((xhr) => {
      xhr.status = 429;
      xhr.responseText = "slow down";
      xhr.onload?.();
    });

    const result = expect(upload(file, ticket())).rejects.toMatchObject({
      code: "upload_refused",
      status: 429,
      message: "Mux refused the upload (429)",
    });

    await vi.advanceTimersByTimeAsync(9000);
    await result;
    expect(send).toHaveBeenCalledTimes(5);
  });

  it("goes on from the byte after a Range that ends inside the chunk sent", async () => {
    pieceSize = 4;
    answer = once(isChunk(16), keep(8, partly));
    const onProgress = vi.fn();

    await upload(file, ticket(), { onProgress });

    expect(ranges()).toEqual(["bytes 0-15/40", "bytes 16-31/40", "bytes 24-39/40"]);
    expect(bodies()).toEqual([slice(0, 16), slice(16, 32), slice(24, 40)]);
    expect(onProgress.mock.calls.flat()).toEqual(tenths);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("goes on from the end of the chunk when its 308 shows no Range", async () => {
    pieceSize = 4;
    answer = once(isChunk(0), keep(16, reply(308)));
    const onProgress = vi.fn();

    await upload(file, ticket(), { onProgress });

    expect(ranges()).toEqual(["bytes 0-15/40", "bytes 16-31/40", "bytes 32-39/40"]);
    expect(bodies()).toEqual([slice(0, 16), slice(16, 32), slice(32, 40)]);
    expect(onProgress.mock.calls.flat()).toEqual(tenths);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("completes against a server that never shows a Range", async () => {
    pieceSize = 4;
    answer = hidden;
    const onProgress = vi.fn();

    await upload(file, ticket(), { onProgress });

    expect(ranges()).toEqual(["bytes 0-15/40", "bytes 16-31/40", "bytes 32-39/40"]);
    expect(bodies()).toEqual([slice(0, 16), slice(16, 32), slice(32, 40)]);
    expect(onProgress.mock.calls.flat()).toEqual(tenths);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("starts from the first byte after a failed chunk when a Range is never shown", async () => {
    pieceSize = 4;
    const failed = once(isChunk(16), reply(503));
    answer = (seen, res, req) => failed(seen, res, req) || hidden(seen, res, req);
    const onProgress = vi.fn();

    await upload(file, ticket(), { onProgress });

    expect(ranges()).toEqual([
      "bytes 0-15/40",
      "bytes 16-31/40",
      "bytes */40",
      "bytes 0-15/40",
      "bytes 16-31/40",
      "bytes 32-39/40",
    ]);
    expect(bodies()).toEqual([
      slice(0, 16),
      slice(16, 32),
      [],
      slice(0, 16),
      slice(16, 32),
      slice(32, 40),
    ]);
    expect(onProgress.mock.calls.flat()).toEqual(tenths);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("sends the same bytes again when the Range ends before the chunk sent", async () => {
    pieceSize = 4;
    answer = once(isChunk(16), (_seen, res) => {
      stored = stored.subarray(0, 8);
      incomplete(res);
      return true;
    });
    const onProgress = vi.fn();

    await upload(file, ticket(), { onProgress });

    expect(ranges()).toEqual([
      "bytes 0-15/40",
      "bytes 16-31/40",
      "bytes */40",
      "bytes 8-23/40",
      "bytes 24-39/40",
    ]);
    expect(bodies()).toEqual([slice(0, 16), slice(16, 32), [], slice(8, 24), slice(24, 40)]);
    expect(onProgress.mock.calls.flat()).toEqual(tenths);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("gives up when the stored Range never moves forward", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    answer = reply(308, "", { Range: "bytes=0-7" });

    await expect(settleWithTimers(upload(file, ticket()))).rejects.toMatchObject({
      code: "upload_interrupted",
      message: "The upload to Mux stopped moving forward",
    });
    expect(ranges()).toEqual([
      "bytes 0-15/40",
      "bytes 8-23/40",
      ...Array.from({ length: 4 }, () => ["bytes */40", "bytes 8-23/40"]).flat(),
    ]);
  });

  it("reports progress within a chunk and never lets it fall after a resume", async () => {
    pieceSize = 4;
    answer = once(isChunk(16), keep(4, reply(503)));
    const onProgress = vi.fn();

    await upload(file, ticket(), { onProgress });

    expect(ranges()).toContain("bytes 20-35/40");
    expect(onProgress.mock.calls.flat()).toEqual([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("counts failures again from zero once the upload advances", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const attempts = new Map<string, number>();
    answer = (seen, res, req) => {
      if (isStatus(seen)) {
        return false;
      }
      const attempt = (attempts.get(seen.range) ?? 0) + 1;
      attempts.set(seen.range, attempt);
      return attempt <= 2 && reply(500)(seen, res, req);
    };

    await settleWithTimers(upload(file, ticket()));
    expect(stored.equals(bytes)).toBe(true);
  });

  it("waits for the browser to come back online, then goes on from the host's offset", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { listeners, paused, comeOnline } = stubBrowser(false);
    answer = once(isChunk(16), keep(8, drop));
    const done = upload(file, ticket());
    await paused();

    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(ranges()).toEqual(["bytes 0-15/40", "bytes 16-31/40"]);

    comeOnline();
    await done;

    expect(ranges()).toEqual(["bytes 0-15/40", "bytes 16-31/40", "bytes */40", "bytes 24-39/40"]);
    expect(stored.equals(bytes)).toBe(true);
    expect(listeners.size).toBe(0);
  });

  it("counts only the failures while online", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const send = stubXhr((xhr) => xhr.onerror?.(new Event("error")));
    const { browser, listeners, paused, comeOnline } = stubBrowser(false);
    const done = upload(file, ticket());
    done.catch(() => {});
    for (let outage = 1; outage <= 7; outage += 1) {
      await paused();
      expect(send).toHaveBeenCalledTimes(outage);
      if (outage < 7) {
        comeOnline();
        browser.onLine = false;
      }
    }
    comeOnline();

    await expect(settleWithTimers(done)).rejects.toMatchObject({ code: "upload_interrupted" });
    expect(send).toHaveBeenCalledTimes(7 + 5);
    expect(listeners.size).toBe(0);
  });

  it("stops waiting for the browser to come back online when the signal aborts", async () => {
    const send = stubXhr((xhr) => xhr.onerror?.(new Event("error")));
    const { listeners, paused, comeOnline } = stubBrowser(false);
    const controller = new AbortController();
    const reason = new Error("cancelled");
    const done = upload(file, ticket(), { signal: controller.signal });
    done.catch(() => {});
    await paused();

    controller.abort(reason);

    await expect(done).rejects.toBe(reason);
    expect(listeners.size).toBe(0);
    comeOnline();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("rejects a refused chunk at once while the browser is offline", async () => {
    const { listeners } = stubBrowser(false);
    answer = reply(403, "expired");

    await expect(upload(file, ticket())).rejects.toMatchObject({
      code: "upload_refused",
      status: 403,
    });
    expect(requests).toHaveLength(1);
    expect(listeners.size).toBe(0);
  });

  it("rejects as interrupted when a 2xx answer is not one it can use", async () => {
    answer = reply(202, "queued");

    const error = await upload(file, ticket()).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: "upload_interrupted",
      message: "Mux gave an answer the upload cannot use (202)",
    });
    expect(error).not.toHaveProperty("status");
    expect(requests).toHaveLength(1);
  });

  it.each([
    ["a file of one chunk", 40, [[0.5], [1]], ["bytes 0-39/40"]],
    [
      "a file of three chunks",
      16,
      [[0.4], [0.8], [1]],
      ["bytes 0-15/40", "bytes 16-31/40", "bytes 32-39/40"],
    ],
  ])("stores %s although onProgress throws", async (_name, chunkSize, calls, sent) => {
    pieceSize = chunkSize === 40 ? 20 : 0;
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const error = new Error("callback");
    const onProgress = vi.fn(() => {
      throw error;
    });

    await upload(file, { protocol: "chunked-put", uploadUrl: url, chunkSize }, { onProgress });

    expect(stored.equals(bytes)).toBe(true);
    expect(ranges()).toEqual(sent);
    expect(onProgress.mock.calls).toEqual(calls);
    expect(report.mock.calls).toEqual(calls.map(() => [error]));
  });

  it("stops when the signal aborts", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled");
    answer = once(isChunk(16), () => {
      controller.abort(reason);
      return true;
    });

    await expect(upload(file, ticket(), { signal: controller.signal })).rejects.toBe(reason);
    expect(ranges()).toEqual(["bytes 0-15/40", "bytes 16-31/40"]);
  });

  it("stops while waiting to try again", async () => {
    vi.useFakeTimers();
    const send = stubXhr((xhr) => xhr.onerror?.(new Event("error")));
    const controller = new AbortController();
    const reason = new Error("cancelled");

    const result = expect(upload(file, ticket(), { signal: controller.signal })).rejects.toBe(
      reason,
    );
    await vi.advanceTimersByTimeAsync(500);
    controller.abort(reason);

    await result;
    expect(send).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sends nothing when the signal is already aborted", async () => {
    const reason = new Error("cancelled");

    await expect(upload(file, ticket(), { signal: AbortSignal.abort(reason) })).rejects.toBe(
      reason,
    );
    expect(requests).toHaveLength(0);
  });

  it("refuses a ticket of another protocol", async () => {
    const other: UploadTicket = {
      protocol: "tus",
      uploadUrl: url,
      create: false,
      headers: {},
      metadata: {},
      chunkSize: null,
    };

    await expect(upload(file, other)).rejects.toMatchObject({
      code: "upload_unsupported",
      message: `@headless-lms/adapter-video-mux/client uploads with "chunked-put" and was given a "tus" ticket: the frontend and the deployment's VIDEO_HOST do not match`,
    });
    expect(requests).toHaveLength(0);
  });

  describe("with secrets in the ticket", () => {
    const uploadUrl = "https://upload.test/s3cr3t-path/abc?sig=s3cr3t-query";
    const secret: UploadTicket = { protocol: "chunked-put", uploadUrl, chunkSize: 16 };
    const answerWith = (status: number) => (xhr: Parameters<Parameters<typeof stubXhr>[0]>[0]) => {
      xhr.status = status;
      xhr.responseText = `no: ${uploadUrl}`;
      xhr.onload?.();
    };

    it.each([
      ["a refusal", "upload_refused", answerWith(403)],
      ["a host that keeps failing", "upload_refused", answerWith(503)],
      ["an answer it cannot use", "upload_interrupted", answerWith(202)],
    ])("leaves them out of the message and in the cause after %s", async (_name, code, act) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      stubXhr(act);

      const error = (await settleWithTimers(upload(file, secret)).catch(
        (cause: unknown) => cause,
      )) as Error;

      expect(error).toMatchObject({ code, cause: `no: ${uploadUrl}` });
      expect(error.message).not.toContain("s3cr3t");
    });

    it("leaves them out of the message when the upload stops moving forward", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      stubXhr((xhr) => {
        xhr.getResponseHeader = () => "bytes=0-7";
        answerWith(308)(xhr);
      });

      const error = (await settleWithTimers(upload(file, secret)).catch(
        (cause: unknown) => cause,
      )) as Error;

      expect(error).toMatchObject({
        code: "upload_interrupted",
        message: "The upload to Mux stopped moving forward",
      });
    });

    it("leaves them out of the message when the request cannot be sent", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const thrown = new Error(`cannot open ${uploadUrl}`);
      vi.stubGlobal(
        "XMLHttpRequest",
        class {
          open() {
            throw thrown;
          }
        },
      );

      const error = (await settleWithTimers(upload(file, secret)).catch(
        (cause: unknown) => cause,
      )) as Error;

      expect(error).toMatchObject({ code: "upload_interrupted", cause: thrown });
      expect(error.message).not.toContain("s3cr3t");
    });

    it("leaves them out of the message for a ticket of another protocol", async () => {
      const wrong: UploadTicket = {
        protocol: "put",
        uploadUrl,
        headers: { Authorization: "s3cr3t-header" },
      };

      const error = (await upload(file, wrong).catch((cause: unknown) => cause)) as Error;

      expect(error).toMatchObject({ code: "upload_unsupported" });
      expect(error.message).not.toContain("s3cr3t");
    });
  });
});
