import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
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

const incomplete = (res: ServerResponse) => {
  res.statusCode = 308;
  if (stored.length > 0) {
    res.setHeader("Range", `bytes=0-${stored.length - 1}`);
  }
  res.end();
};

const accept: Answer = (seen, res) => {
  const chunk = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(seen.range);
  if (chunk) {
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

beforeEach(async () => {
  requests = [];
  stored = Buffer.alloc(0);
  answer = () => false;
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
    answer = once(isChunk(16), drop);

    await upload(file, ticket());

    expect(ranges()).toEqual([
      "bytes 0-15/40",
      "bytes 16-31/40",
      "bytes */40",
      "bytes 16-31/40",
      "bytes 32-39/40",
    ]);
    expect(requests[2]?.body.length).toBe(0);
    expect(stored.equals(bytes)).toBe(true);
  });

  it("starts again from the first byte when no Range is reported", async () => {
    const failed = once(isChunk(16), reply(503));
    const forgotten = once(isStatus, reply(308));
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
    const fetchStub = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchStub);

    const result = expect(upload(file, ticket())).rejects.toThrow("fetch failed");

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchStub).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchStub).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchStub).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(5000);
    await result;
    expect(fetchStub).toHaveBeenCalledTimes(5);
  });

  it("rejects with the last answer when the provider keeps failing", async () => {
    vi.useFakeTimers();
    const fetchStub = vi.fn(async () => new Response("slow down", { status: 429 }));
    vi.stubGlobal("fetch", fetchStub);

    const result = expect(upload(file, ticket())).rejects.toThrow(
      "Mux refused the upload (429): slow down",
    );

    await vi.advanceTimersByTimeAsync(9000);
    await result;
    expect(fetchStub).toHaveBeenCalledTimes(5);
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
    let settled = false;

    const result = upload(file, ticket()).finally(() => (settled = true));
    while (!settled) {
      await new Promise((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(1000);
    }

    await result;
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
    const fetchStub = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchStub);
    const controller = new AbortController();
    const reason = new Error("cancelled");

    const result = expect(upload(file, ticket(), { signal: controller.signal })).rejects.toBe(
      reason,
    );
    await vi.advanceTimersByTimeAsync(500);
    controller.abort(reason);

    await result;
    expect(fetchStub).toHaveBeenCalledTimes(2);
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
