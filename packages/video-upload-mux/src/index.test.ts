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
let silent: boolean;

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
      if (!silent) {
        this.upload.onprogress?.({ loaded: sent + piece.length, total: data.length });
      }
    }
    outgoing.end();
  }
}

const stubXhr = (
  outcome: (xhr: {
    status: number;
    responseText: string;
    onload: (() => void) | null;
    onerror: (() => void) | null;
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
      onerror: (() => void) | null = null;
      open() {}
      setRequestHeader() {}
      getResponseHeader() {
        return null;
      }
      abort() {}
      send() {
        send();
        queueMicrotask(() => outcome(this));
      }
    },
  );
  return send;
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
  silent = false;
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

    await expect(upload(file, ticket())).rejects.toThrow("Mux refused the upload (403): expired");
    expect(requests).toHaveLength(1);
  });

  it("gives up after five failed attempts in a row", async () => {
    vi.useFakeTimers();
    const send = stubXhr((xhr) => xhr.onerror?.());

    const result = expect(upload(file, ticket())).rejects.toThrow(
      "The upload to Mux lost its connection",
    );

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

    const result = expect(upload(file, ticket())).rejects.toThrow(
      "Mux refused the upload (429): slow down",
    );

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

  it("sends the first chunk again when its 308 shows no Range", async () => {
    pieceSize = 4;
    answer = once(isChunk(0), partly);
    const onProgress = vi.fn();

    await upload(file, ticket(), { onProgress });

    expect(ranges()).toEqual([
      "bytes 0-15/40",
      "bytes */40",
      "bytes 0-15/40",
      "bytes 16-31/40",
      "bytes 32-39/40",
    ]);
    expect(bodies()).toEqual([slice(0, 16), [], slice(0, 16), slice(16, 32), slice(32, 40)]);
    expect(onProgress.mock.calls.flat()).toEqual(tenths);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("goes back to the first byte when a later chunk's 308 shows no Range", async () => {
    pieceSize = 4;
    answer = once(isChunk(16), forget);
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
    expect(onProgress.mock.calls.flat()).toEqual(tenths);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("counts no bytes as stored for a 308 that shows no Range", async () => {
    silent = true;
    answer = once(isChunk(0), partly);
    const reports: [number, number][] = [];

    await upload(file, ticket(), {
      onProgress: (fraction) => reports.push([fraction, requests.length]),
    });

    expect(ranges()).toEqual([
      "bytes 0-15/40",
      "bytes */40",
      "bytes 0-15/40",
      "bytes 16-31/40",
      "bytes 32-39/40",
    ]);
    expect(reports).toEqual([
      [0.4, 3],
      [0.8, 4],
      [1, 5],
    ]);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("gives up when every chunk is answered by a 308 without a Range", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    answer = partly;
    const onProgress = vi.fn();

    await expect(settleWithTimers(upload(file, ticket(), { onProgress }))).rejects.toThrow(
      "Mux refused the upload (308): ",
    );
    expect(ranges()).toEqual([
      "bytes 0-15/40",
      ...Array.from({ length: 4 }, () => ["bytes */40", "bytes 0-15/40"]).flat(),
    ]);
    expect(onProgress.mock.calls).toEqual([[0.4]]);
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

    await expect(settleWithTimers(upload(file, ticket()))).rejects.toThrow(
      "Mux refused the upload (308): ",
    );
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
    const send = stubXhr((xhr) => xhr.onerror?.());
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

    await expect(upload(file, other)).rejects.toThrow(
      `@headless-lms/video-upload-mux uploads with "chunked-put" and was given a "tus" ticket: the frontend and the deployment's VIDEO_HOST do not match`,
    );
    expect(requests).toHaveLength(0);
  });
});
