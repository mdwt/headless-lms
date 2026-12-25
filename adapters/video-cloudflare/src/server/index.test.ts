import { createHmac, generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { InvalidVideoNotificationError, VideoUploadRefusedError } from "@headless-lms/core/types";
import {
  CONTRACT_UPLOAD,
  videoHostContract,
  type VideoHostContractHarness,
} from "@headless-lms/core/shared/video-host-contract";
import {
  CloudflareStreamVideoHost,
  type CloudflareStreamConfig,
  type CloudflareStreamDeps,
} from "./index.js";

const BASE = "https://api.cloudflare.com/client/v4";
const STREAM = `${BASE}/accounts/acct_1/stream`;
const NOW = new Date("2026-03-04T05:06:07.890Z");
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);
const UID = "ea95132c15732412d22c1476fa83f27a";
const WEBHOOK_SECRET = "85011ed3a913c6ad5f9cf6c5573cc0a7";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const signingKey = Buffer.from(privateKey.export({ type: "pkcs1", format: "pem" })).toString(
  "base64",
);

const config: CloudflareStreamConfig = {
  accountId: "acct_1",
  apiToken: "token_1",
  customerCode: "abc",
  signingKeyId: "key_1",
  signingKey,
};

interface RecordedRequest {
  method: string;
  url: string;
  headers: Headers;
  body: string;
  signal: AbortSignal | undefined;
}

type Answer = (request: RecordedRequest) => Response | Promise<Response>;

function recorder(answer: Answer) {
  const requests: RecordedRequest[] = [];
  const fake: typeof fetch = async (input, init) => {
    const request = {
      method: init?.method ?? "GET",
      url: String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : "",
      signal: init?.signal ?? undefined,
    };
    requests.push(request);
    return answer(request);
  };
  return { fetch: fake, requests };
}

function never({ signal }: RecordedRequest): Promise<Response> {
  return new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason));
  });
}

function envelope(result: unknown, status = 200): Response {
  return Response.json({ result, success: true, errors: [], messages: [] }, { status });
}

function refusal(
  status: number,
  message = "No route for the URI",
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    { errors: [{ code: 7003, message }], messages: [], result: null, success: false },
    { status, headers },
  );
}

function rateLimited(retryAfter: string): Response {
  return refusal(429, undefined, {
    Ratelimit: `"default";r=0;t=${retryAfter}`,
    "Ratelimit-Policy": '"default";q=1200;w=300',
    "retry-after": retryAfter,
  });
}

function videoDetails(overrides: {
  uid?: string;
  state: string;
  pctComplete?: string;
  errorReasonCode?: string;
  errorReasonText?: string;
  duration?: number;
  size?: number;
}) {
  const uid = overrides.uid ?? UID;
  return {
    uid,
    creator: "org_1",
    thumbnail: `https://customer-abc.cloudflarestream.com/${uid}/thumbnails/thumbnail.jpg`,
    thumbnailTimestampPct: 0,
    readyToStream: overrides.state === "ready",
    status: {
      state: overrides.state,
      pctComplete: overrides.pctComplete ?? "",
      errorReasonCode: overrides.errorReasonCode ?? "",
      errorReasonText: overrides.errorReasonText ?? "",
    },
    meta: { name: "org_1/asset_1" },
    created: "2026-03-04T05:06:07.890Z",
    modified: "2026-03-04T05:06:07.890Z",
    size: overrides.size ?? 0,
    preview: `https://customer-abc.cloudflarestream.com/${uid}/watch`,
    allowedOrigins: [],
    requireSignedURLs: true,
    uploaded: null,
    uploadExpiry: "2026-03-04T11:06:07Z",
    maxSizeBytes: null,
    maxDurationSeconds: 14400,
    duration: overrides.duration ?? -1,
    input: { width: -1, height: -1 },
    playback: {
      hls: `https://customer-abc.cloudflarestream.com/${uid}/manifest/video.m3u8`,
      dash: `https://customer-abc.cloudflarestream.com/${uid}/manifest/video.mpd`,
    },
    watermark: null,
  };
}

function hostAnswering(
  answer: Answer,
  overrides: Partial<CloudflareStreamConfig> = {},
  deps: CloudflareStreamDeps = {},
) {
  const { fetch, requests } = recorder(answer);
  const waits: number[] = [];
  const sleep = async (ms: number) => {
    waits.push(ms);
  };
  const host = new CloudflareStreamVideoHost(
    { ...config, ...overrides },
    { fetch, now: () => NOW, sleep, ...deps },
  );
  return { host, requests, waits };
}

function setup(): VideoHostContractHarness {
  const videos = new Map<string, ReturnType<typeof videoDetails>>();
  let created = 0;
  const { host, requests } = hostAnswering((request) => {
    if (request.method === "POST") {
      created += 1;
      const uid = `video${created}`;
      videos.set(uid, videoDetails({ uid, state: "pendingupload" }));
      return new Response(null, {
        status: 201,
        headers: {
          Location: `https://upload.cloudflarestream.com/tus/${uid}`,
          "stream-media-id": uid,
        },
      });
    }
    const uid = request.url.slice(`${STREAM}/`.length);
    const video = videos.get(uid);
    if (!video) {
      return refusal(404);
    }
    if (request.method === "DELETE") {
      videos.delete(uid);
      return new Response(null, { status: 200 });
    }
    return envelope(video);
  });
  return {
    host,
    provider: {
      receiveUpload(key) {
        videos.set(key, videoDetails({ uid: key, state: "queued" }));
      },
      finishProcessing(key, durationSeconds) {
        videos.set(
          key,
          videoDetails({
            uid: key,
            state: "ready",
            pctComplete: "100.000000",
            duration: durationSeconds ?? -1,
            size: CONTRACT_UPLOAD.size,
          }),
        );
      },
      failProcessing(key, reason) {
        videos.set(
          key,
          videoDetails({
            uid: key,
            state: "error",
            errorReasonCode: "ERR_MALFORMED_VIDEO",
            errorReasonText: reason,
          }),
        );
      },
      holds: (key) => videos.has(key),
      calls: () => requests.length,
    },
    expects: { delivery: "hls", processes: true, downloadable: false, replacesKey: false },
  };
}

describe("VideoHost contract", () => {
  for (const c of videoHostContract(setup)) {
    it(c.name, c.run);
  }
});

describe("createUpload", () => {
  const created = () =>
    new Response(null, {
      status: 201,
      headers: {
        Location: "https://upload.cloudflarestream.com/tus/link_1?tusv2=true",
        "stream-media-id": UID,
      },
    });

  function metadataOf(request: RecordedRequest | undefined) {
    return Object.fromEntries(
      (request?.headers.get("Upload-Metadata") ?? "").split(",").map((pair) => {
        const [key = "", value] = pair.split(" ");
        return [key, value === undefined ? null : Buffer.from(value, "base64").toString()];
      }),
    );
  }

  it("createUpload reserves a tus upload tagged with the org and the asset", async () => {
    const { host, requests } = hostAnswering(created);

    const plan = await host.createUpload(CONTRACT_UPLOAD);

    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request?.method).toBe("POST");
    expect(request?.url).toBe(`${STREAM}?direct_user=true`);
    expect(request?.headers.get("Authorization")).toBe("Bearer token_1");
    expect(request?.headers.get("Tus-Resumable")).toBe("1.0.0");
    expect(request?.headers.get("Upload-Length")).toBe("1503238553");
    expect(request?.headers.get("Upload-Creator")).toBe("org_1");
    expect(metadataOf(request)).toEqual({
      maxDurationSeconds: "14400",
      requiresignedurls: null,
      expiry: "2026-03-04T11:06:07Z",
      name: "org_1/asset_1",
    });
    expect(plan).toEqual({
      key: UID,
      upload: {
        protocol: "tus",
        url: "https://upload.cloudflarestream.com/tus/link_1?tusv2=true",
        create: false,
        headers: {},
        metadata: {},
        chunkSize: 52428800,
        expiresInSeconds: 21600,
      },
    });
  });

  it("uses the configured reservation, link lifetime and API address", async () => {
    const { host, requests } = hostAnswering(created, {
      maxDurationSeconds: 3600,
      uploadExpirySeconds: 600,
      apiBaseUrl: "https://api.example.com/v4/",
    });

    const { upload } = await host.createUpload(CONTRACT_UPLOAD);

    expect(requests[0]?.url).toBe(
      "https://api.example.com/v4/accounts/acct_1/stream?direct_user=true",
    );
    expect(metadataOf(requests[0])).toMatchObject({
      maxDurationSeconds: "3600",
      expiry: "2026-03-04T05:16:07Z",
    });
    expect(upload.expiresInSeconds).toBe(600);
  });

  it.each([413, 429])("refuses an upload over the account's limits: %i", async (status) => {
    const { host } = hostAnswering(() => refusal(status, "the reason Cloudflare gives"));

    const refused = host.createUpload(CONTRACT_UPLOAD);

    await expect(refused).rejects.toBeInstanceOf(VideoUploadRefusedError);
    await expect(refused).rejects.toThrow("the reason Cloudflare gives");
  });

  it("does not call a rate limit on the API a refused upload", async () => {
    const { host } = hostAnswering(() => rateLimited("30"));

    const failed = host.createUpload(CONTRACT_UPLOAD);

    await expect(failed).rejects.toThrow(/429/);
    await expect(failed).rejects.not.toBeInstanceOf(VideoUploadRefusedError);
  });

  it("fails with the status and Cloudflare's text on any other answer", async () => {
    const { host } = hostAnswering(() => new Response("Decoding Error", { status: 400 }));

    const failed = host.createUpload(CONTRACT_UPLOAD);

    await expect(failed).rejects.toThrow(/400.*Decoding Error/);
    await expect(failed).rejects.not.toBeInstanceOf(VideoUploadRefusedError);
  });

  it("fails when the answer names no video or no upload link", async () => {
    const { host } = hostAnswering(() => new Response(null, { status: 201 }));

    await expect(host.createUpload(CONTRACT_UPLOAD)).rejects.toThrow(/stream-media-id/);
  });
});

describe("a request that hangs", () => {
  const video = { orgId: "org_1", assetId: "asset_1", key: UID };
  const operations: [string, (host: CloudflareStreamVideoHost) => Promise<unknown>][] = [
    ["create the upload", (host) => host.createUpload(CONTRACT_UPLOAD)],
    ["read the video", (host) => host.uploaded(video)],
    ["read the video", (host) => host.status(video)],
    ["delete the video", (host) => host.remove(UID)],
    [
      "read the minutes viewed",
      (host) => host.usage({ orgIds: ["org_1"], from: new Date(0), to: NOW }),
    ],
  ];

  it.each(operations)("is given up and named: %s", { timeout: 1000 }, async (name, run) => {
    const { host, requests } = hostAnswering(never, {}, { requestTimeoutMs: 20 });

    const error = await run(host).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(`Cloudflare Stream did not answer in 0.02 s: ${name}`);
    expect(String(error)).not.toContain("token_1");
    expect(requests).toHaveLength(
      ["delete the video", "read the minutes viewed"].includes(name) ? 2 : 1,
    );
  });

  it("is given up when the body stops half way", { timeout: 1000 }, async () => {
    const { host } = hostAnswering(
      ({ signal }) =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"result":'));
              signal?.addEventListener("abort", () => controller.error(signal.reason));
            },
          }),
        ),
      {},
      { requestTimeoutMs: 20 },
    );

    await expect(host.status(video)).rejects.toThrow(/did not answer in 0.02 s: read the video/);
  });

  it("has ten seconds by default", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { host } = hostAnswering(() => envelope(videoDetails({ state: "queued" })));

    await host.status(video);

    expect(timeout.mock.calls).toEqual([[10000]]);
    timeout.mockRestore();
  });
});

describe("a request that cannot be used", () => {
  const video = { orgId: "org_1", assetId: "asset_1", key: UID };
  const errorOf = (call: Promise<unknown>) =>
    call.then(
      () => undefined,
      (thrown: Error) => thrown,
    );

  const lost: [string, Error][] = [
    [
      "connect ECONNREFUSED 127.0.0.1:1",
      new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:1") }),
    ],
    [
      "connect ECONNREFUSED ::1:1; connect ECONNREFUSED 127.0.0.1:1",
      new TypeError("fetch failed", {
        cause: new AggregateError([
          new Error("connect ECONNREFUSED ::1:1"),
          new Error("connect ECONNREFUSED 127.0.0.1:1"),
        ]),
      }),
    ],
    ["fetch failed", new TypeError("fetch failed")],
  ];

  it.each(lost)(
    "names the operation and the reason of a lost connection: %s",
    async (reason, cause) => {
      const { host } = hostAnswering(() => Promise.reject(cause));

      const reading = await errorOf(host.status(video));
      const creating = await errorOf(host.createUpload(CONTRACT_UPLOAD));

      expect(reading?.message).toBe(
        `Cloudflare Stream could not be reached for read the video: ${reason}`,
      );
      expect(reading?.cause).toBe(cause);
      expect(creating?.message).toBe(
        `Cloudflare Stream could not be reached for create the upload: ${reason}`,
      );
      expect(String(creating)).not.toContain("token_1");
    },
  );

  it("names the operation of an answer that is cut off", async () => {
    const { host } = hostAnswering(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(
                new TypeError("terminated", { cause: new Error("other side closed") }),
              );
            },
          }),
        ),
    );

    await expect(host.status(video)).rejects.toThrow(
      "Cloudflare Stream could not be reached for read the video: other side closed",
    );
  });

  it.each(["<html>bad gateway</html>", "", "null", '{"success":true}'])(
    "names the operation of a 200 it cannot read, without its text: %j",
    async (body) => {
      const { host } = hostAnswering(() => new Response(body));

      const error = await errorOf(host.status(video));

      expect(error?.message).toBe(
        "Cloudflare Stream answered 200 to read the video with a body that cannot be read",
      );
    },
  );

  it("names the operation of an analytics answer it cannot read", async () => {
    const { host } = hostAnswering(() => new Response("<html>"));

    await expect(host.usage({ orgIds: ["org_1"], from: new Date(0), to: NOW })).rejects.toThrow(
      "Cloudflare Stream answered 200 to read the minutes viewed with a body that cannot be read",
    );
  });
});

describe("check", () => {
  const keys = (...ids: string[]) =>
    envelope(ids.map((id) => ({ id, key_id: `${id}-uid`, created: "2026-01-01T00:00:00Z" })));

  it("passes when the account lists the signing key", async () => {
    const { host, requests } = hostAnswering(() => keys("key_0", "key_1"));

    await expect(host.check()).resolves.toEqual({ unchecked: [] });

    expect(requests.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `GET ${STREAM}/keys`,
    ]);
    expect(requests[0]!.headers.get("authorization")).toBe("Bearer token_1");
  });

  it("fails when the account has no signing key with the configured id", async () => {
    const { host } = hostAnswering(() => keys("key_0"));

    await expect(host.check()).rejects.toThrow(
      "Cloudflare Stream has no signing key with the id key_1, so every playback link would be refused. Set CLOUDFLARE_STREAM_SIGNING_KEY_ID to the id of a key of the account.",
    );
  });

  it.each([400, 401, 403])("fails when the key list answers %d", async (status) => {
    const { host } = hostAnswering(() => refusal(status, "Authentication error"));

    await expect(host.check()).rejects.toThrow(
      `Cloudflare Stream answered ${status} to a list of the account's signing keys, so the account id or the API token is wrong: Authentication error`,
    );
  });

  it("asks again after a server error and passes on the answer", async () => {
    const answers = [refusal(502), keys("key_1")];
    const { host, requests } = hostAnswering(() => answers.shift()!);

    await expect(host.check()).resolves.toEqual({ unchecked: [] });

    expect(requests).toHaveLength(2);
  });

  it("passes with what it could not check when Cloudflare does not answer", async () => {
    const { host, requests } = hostAnswering(() => {
      throw new TypeError("fetch failed");
    });

    await expect(host.check()).resolves.toEqual({
      unchecked: [
        "Cloudflare Stream could not be asked whether the account, API token and signing key work: fetch failed",
      ],
    });
    expect(requests).toHaveLength(3);
  });

  it("passes with what it could not check when Cloudflare keeps answering 503", async () => {
    const { host } = hostAnswering(() => refusal(503));

    await expect(host.check()).resolves.toEqual({
      unchecked: [
        "Cloudflare Stream could not be asked whether the account, API token and signing key work: it answered 503",
      ],
    });
  });
});

describe("the API token", () => {
  it.each([
    "secret\n_token",
    "secret_token\n",
    "secret token",
    "secret\u0000token",
    "secret\u00a0token",
  ])("is rejected without being quoted when no header can carry it: %j", (apiToken) => {
    let message = "";
    try {
      hostAnswering(() => envelope(null), { apiToken });
    } catch (error) {
      message = String(error);
    }

    expect(message).toMatch(/apiToken/);
    expect(message).not.toContain(apiToken);
    expect(message).not.toContain("secret");
  });
});

describe("the config", () => {
  it.each<[keyof CloudflareStreamConfig, unknown[]]>([
    ["apiToken", [""]],
    ["customerCode", ["", "ABC", "a b", "abc/", "customer-abc.cloudflarestream.com"]],
    ["maxDurationSeconds", [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]],
    ["uploadExpirySeconds", [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]],
  ])("is refused by the name of the option when it cannot work: %s", (option, values) => {
    for (const value of values) {
      expect(() => hostAnswering(() => envelope(null), { [option]: value })).toThrow(
        `Cloudflare Stream ${option} must`,
      );
    }
  });

  it("may give every count its smallest value", () => {
    expect(() =>
      hostAnswering(() => envelope(null), { maxDurationSeconds: 1, uploadExpirySeconds: 1 }),
    ).not.toThrow();
  });
});

describe("status", () => {
  const video = { orgId: "org_1", assetId: "asset_1", key: UID };

  it.each([
    [videoDetails({ state: "pendingupload" }), { state: "awaiting-upload" }],
    [videoDetails({ state: "downloading" }), { state: "processing" }],
    [videoDetails({ state: "queued" }), { state: "processing" }],
    [
      videoDetails({ state: "inprogress", pctComplete: "42.500000" }),
      { state: "processing", percent: 42 },
    ],
    [
      videoDetails({
        state: "ready",
        pctComplete: "100.000000",
        duration: 780,
        size: 1503238553,
      }),
      { state: "ready", size: 1503238553, durationSeconds: 780 },
    ],
    [
      videoDetails({ state: "ready", duration: -1, size: 1503238553 }),
      { state: "ready", size: 1503238553, durationSeconds: null },
    ],
    [videoDetails({ state: "ready", duration: 780 }), { state: "ready", durationSeconds: 780 }],
    [
      videoDetails({
        state: "error",
        errorReasonCode: "ERR_DURATION_EXCEED_CONSTRAINT",
        errorReasonText: "The video is longer than the upload allows.",
      }),
      {
        state: "failed",
        stage: "processing",
        reason: "The video is longer than the upload allows.",
        code: "ERR_DURATION_EXCEED_CONSTRAINT",
      },
    ],
    [
      videoDetails({ state: "error" }),
      {
        state: "failed",
        stage: "processing",
        reason: "Cloudflare Stream could not process the video",
      },
    ],
  ])("maps each Cloudflare state: $status.state $status.pctComplete", async (details, expected) => {
    const { host, requests } = hostAnswering(() => envelope(details));

    expect(await host.status(video)).toEqual(expected);
    expect(await host.uploaded(video)).toEqual(expected);
    expect(requests.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `GET ${STREAM}/${UID}`,
      `GET ${STREAM}/${UID}`,
    ]);
    expect(requests[0]?.headers.get("Authorization")).toBe("Bearer token_1");
  });

  it("maps a 404 to a missing video", async () => {
    const { host } = hostAnswering(() => refusal(404));

    const expected = { state: "failed", stage: "missing", reason: expect.any(String) };
    expect(await host.status(video)).toEqual(expected);
    expect(await host.uploaded(video)).toEqual(expected);
  });

  it("fails on a state it does not know and on an error answer", async () => {
    const unknown = hostAnswering(() => envelope(videoDetails({ state: "live-inprogress" })));
    const denied = hostAnswering(() => refusal(403, "Authentication error"));

    await expect(unknown.host.status(video)).rejects.toThrow(/live-inprogress/);
    await expect(denied.host.status(video)).rejects.toThrow(/403.*Authentication error/);
  });
});

describe("playback", () => {
  function open(url: string) {
    const [, token = ""] =
      /^https:\/\/customer-abc\.cloudflarestream\.com\/([^/]+)\/manifest\/video\.m3u8$/.exec(url) ??
      [];
    const [header = "", payload = "", signature = ""] = token.split(".");
    const decode = (part: string): unknown => JSON.parse(Buffer.from(part, "base64url").toString());
    return {
      valid: verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature, "base64url"),
      ),
      header: decode(header),
      payload: decode(payload),
    };
  }

  it("playback signs an RS256 token for the video", async () => {
    const { host, requests } = hostAnswering(() => envelope(null));

    const { url, delivery } = await host.playback(UID, { expiresInSeconds: 21600 });

    expect(delivery).toBe("hls");
    expect(open(url)).toEqual({
      valid: true,
      header: { alg: "RS256", kid: "key_1" },
      payload: { sub: UID, kid: "key_1", exp: NOW_SECONDS + 21600 },
    });
    expect(requests).toHaveLength(0);
  });

  it("caps the token lifetime at 24 hours", async () => {
    const { host } = hostAnswering(() => envelope(null));

    const { url } = await host.playback(UID, { expiresInSeconds: 200000 });

    expect(open(url).payload).toMatchObject({ exp: NOW_SECONDS + 86400 });
  });

  it("rejects a signing key it cannot read when it is constructed", () => {
    expect(() => hostAnswering(() => envelope(null), { signingKey: "bm90IGEga2V5" })).toThrow(
      /signingKey/,
    );
  });
});

describe("remove", () => {
  it("remove deletes the video", async () => {
    const { host, requests } = hostAnswering(() => new Response(null, { status: 200 }));

    await host.remove(UID);

    expect(requests.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `DELETE ${STREAM}/${UID}`,
    ]);
    expect(requests[0]?.headers.get("Authorization")).toBe("Bearer token_1");
  });

  const passing: [string, Answer, number][] = [
    ["a 5xx", () => refusal(503), 500],
    ["a 429", () => refusal(429), 1000],
    ["a 429 with a retry-after", () => rateLimited("2"), 2000],
    ["a 429 that asks for a long wait", () => rateLimited("300"), 5000],
    ["a 429 with a retry-after it cannot read", () => rateLimited("soon"), 1000],
    ["a lost connection", () => Promise.reject(new TypeError("fetch failed")), 500],
    ["a request that hangs", never, 500],
  ];

  it.each(passing)("is tried once more after %s", async (_, failure, wait) => {
    for (const second of [new Response(null, { status: 200 }), refusal(404)]) {
      let calls = 0;
      const { host, requests, waits } = hostAnswering(
        (request) => {
          calls += 1;
          return calls === 1 ? failure(request) : second;
        },
        {},
        { requestTimeoutMs: 20 },
      );

      await host.remove(UID);

      expect(requests.map(({ method, url }) => `${method} ${url}`)).toEqual([
        `DELETE ${STREAM}/${UID}`,
        `DELETE ${STREAM}/${UID}`,
      ]);
      expect(waits).toEqual([wait]);
    }
  });

  it("fails when the second try fails too", async () => {
    const { host, requests } = hostAnswering(() => refusal(500, "Internal error"));

    await expect(host.remove(UID)).rejects.toThrow(/500.*Internal error/);
    expect(requests).toHaveLength(2);
  });

  it("does not try a refusal again", async () => {
    const { host, requests, waits } = hostAnswering(() => refusal(403, "Authentication error"));

    await expect(host.remove(UID)).rejects.toThrow(/403.*Authentication error/);
    expect(requests).toHaveLength(1);
    expect(waits).toEqual([]);
  });
});

describe("notification", () => {
  const event = (creator: string | null, name: string) =>
    JSON.stringify({
      ...videoDetails({ state: "ready", pctComplete: "100.000000", duration: 5.5, size: 383631 }),
      creator,
      meta: { name },
    });

  const sign = (time: number, body: string, secret = WEBHOOK_SECRET) =>
    `time=${time},sig1=${createHmac("sha256", secret).update(`${time}.${body}`).digest("hex")}`;

  async function notify(body: string, signature?: string) {
    const { host } = hostAnswering(() => envelope(null), { webhookSecret: WEBHOOK_SECRET });
    return host.notification?.({
      headers: { "webhook-signature": signature },
      rawBody: Buffer.from(body),
    });
  }

  async function reasonOf(answer: Promise<unknown>) {
    const error = await answer.then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(InvalidVideoNotificationError);
    return (error as InvalidVideoNotificationError).reason;
  }

  const body = event("org_1", "org_1/asset_1");

  it("has no notification without a webhook secret", () => {
    const { host } = hostAnswering(() => envelope(null));

    expect(host.notification === undefined).toBe(true);
  });

  it.each(["Webhook-Signature", "WEBHOOK-SIGNATURE", "webhook-signature"])(
    "finds the signature in any letter case: %s",
    async (name) => {
      const { host } = hostAnswering(() => envelope(null), { webhookSecret: WEBHOOK_SECRET });
      expect(
        await host.notification?.({
          headers: { "content-type": "application/json", [name]: sign(NOW_SECONDS, body) },
          rawBody: Buffer.from(body),
        }),
      ).toEqual({ orgId: "org_1", assetId: "asset_1" });
    },
  );

  it("names the org and the asset of a signed webhook", async () => {
    expect(await notify(body, sign(NOW_SECONDS, body))).toEqual({
      orgId: "org_1",
      assetId: "asset_1",
    });
  });

  it.each([
    ["org_1", "someone/else"],
    ["org_1", "org_1/"],
    ["org_1", "org_1/asset_1/more"],
    [null, "small.mp4"],
  ])("returns null when the name is not the creator's: %s, %s", async (creator, name) => {
    const other = event(creator, name);
    expect(await notify(other, sign(NOW_SECONDS, other))).toBeNull();
  });

  it.each([
    ["none", undefined],
    ["another secret", sign(NOW_SECONDS, body, "wrong")],
    ["another body", sign(NOW_SECONDS, "{}")],
    ["a short signature", `time=${NOW_SECONDS},sig1=60493e`],
    ["no time", sign(NOW_SECONDS, body).split(",")[1]],
    ["an altered time", sign(NOW_SECONDS, body).replace(/^time=\d+/, `time=${NOW_SECONDS + 1}`)],
  ])("rejects a bad signature: %s", async (_, signature) => {
    expect(await reasonOf(notify(body, signature))).toBe("signature");
  });

  it.each([-301, 301])(
    "rejects a timestamp more than five minutes from now: %i s",
    async (offset) => {
      expect(await reasonOf(notify(body, sign(NOW_SECONDS + offset, body)))).toBe("signature");
    },
  );

  it.each([-299, 299])("accepts a timestamp within five minutes of now: %i s", async (offset) => {
    expect(await notify(body, sign(NOW_SECONDS + offset, body))).not.toBeNull();
  });

  it.each(["not json", "null", "[]", '"text"'])(
    "rejects a body it cannot read: %s",
    async (unreadable) => {
      expect(await reasonOf(notify(unreadable, sign(NOW_SECONDS, unreadable)))).toBe("malformed");
    },
  );
});

describe("usage", () => {
  const period = {
    from: new Date("2026-03-03T00:00:00.000Z"),
    to: new Date("2026-03-04T00:00:00.000Z"),
  };

  const views = (groups: { creator: string; minutesViewed: number }[]) =>
    Response.json({
      data: {
        viewer: {
          accounts: [
            {
              streamMinutesViewedAdaptiveGroups: groups.map(({ creator, minutesViewed }) => ({
                dimensions: { creator },
                sum: { minutesViewed },
              })),
            },
          ],
        },
      },
      errors: null,
    });

  const stored = (creator: string, totalStorageMinutes: number) =>
    envelope({ creator, totalStorageMinutes, totalStorageMinutesLimit: 1000, videoCount: 1 });

  it("usage reads delivered minutes by creator and stored minutes per org", async () => {
    const { host, requests } = hostAnswering((request) =>
      request.url === `${BASE}/graphql`
        ? views([{ creator: "org_1", minutesViewed: 10 }])
        : stored("org_1", 13),
    );

    expect(await host.usage({ orgIds: ["org_1"], ...period })).toEqual({
      org_1: { deliveredSeconds: 600, storedSeconds: 780, storedBytes: null },
    });

    expect(requests.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `POST ${BASE}/graphql`,
      `GET ${STREAM}/storage-usage?creator=org_1`,
    ]);
    expect(requests[0]?.headers.get("Authorization")).toBe("Bearer token_1");
    expect(requests[0]?.headers.get("Content-Type")).toBe("application/json");
    const { query, variables } = JSON.parse(requests[0]?.body ?? "{}");
    expect(query).toContain("streamMinutesViewedAdaptiveGroups");
    expect(query).toContain('creator_in: ["org_1"]');
    expect(variables).toEqual({
      accountTag: "acct_1",
      start: "2026-03-03T00:00:00.000Z",
      end: "2026-03-04T00:00:00.000Z",
    });
  });

  it("asks analytics once and storage once per org, and counts an unwatched org as 0", async () => {
    const orgIds = Array.from({ length: 12 }, (_, i) => `org_${i}`);
    const { host, requests } = hostAnswering((request) =>
      request.method === "POST"
        ? views([{ creator: "org_3", minutesViewed: 2 }])
        : stored(request.url.split("=")[1] ?? "", 1),
    );

    const usage = await host.usage({ orgIds, ...period });

    expect(requests.filter(({ method }) => method === "POST")).toHaveLength(1);
    expect(requests.filter(({ method }) => method === "GET").map(({ url }) => url)).toEqual(
      orgIds.map((orgId) => `${STREAM}/storage-usage?creator=${orgId}`),
    );
    expect(Object.keys(usage)).toEqual(orgIds);
    expect(usage.org_3).toEqual({ deliveredSeconds: 120, storedSeconds: 60, storedBytes: null });
    expect(usage.org_4).toEqual({ deliveredSeconds: 0, storedSeconds: 60, storedBytes: null });
  });

  it("asks nothing when there are no orgs", async () => {
    const { host, requests } = hostAnswering(() => envelope(null));

    expect(await host.usage({ orgIds: [], ...period })).toEqual({});
    expect(requests).toHaveLength(0);
  });

  it("fails on the errors of a 200 analytics answer", async () => {
    const { host } = hostAnswering(() =>
      Response.json({ data: null, errors: [{ message: "not authorized for that account" }] }),
    );

    await expect(host.usage({ orgIds: ["org_1"], ...period })).rejects.toThrow(
      /not authorized for that account/,
    );
  });

  describe("when a storage call fails", () => {
    const orgs = (count: number) => Array.from({ length: count }, (_, i) => `org_${i}`);

    function hostStoring(
      orgIds: string[],
      storage: (orgId: string, request: RecordedRequest) => Response | Promise<Response>,
      deps: CloudflareStreamDeps = {},
    ) {
      const { host, requests, waits } = hostAnswering(
        (request) =>
          request.method === "POST"
            ? views(orgIds.map((creator) => ({ creator, minutesViewed: 10 })))
            : storage(request.url.split("=")[1] ?? "", request),
        {},
        { requestTimeoutMs: 20, ...deps },
      );
      return {
        read: () => host.usage({ orgIds, ...period }),
        asked: (orgId?: string) =>
          requests.filter(
            ({ method, url }) => method === "GET" && (!orgId || url.endsWith(`=${orgId}`)),
          ).length,
        waits,
      };
    }

    const whole = { deliveredSeconds: 600, storedSeconds: 60, storedBytes: null };
    const unstored = { deliveredSeconds: 600, storedSeconds: null, storedBytes: null };

    const failures: [string, Answer][] = [
      ["a 5xx", () => refusal(503)],
      ["a network error", () => Promise.reject(new TypeError("fetch failed"))],
      ["a body it cannot read", () => new Response("<html>")],
      ["a request that hangs", never],
    ];

    it.each(failures)("asks again after %s and takes the answer", async (_, failure) => {
      let calls = 0;
      const { read, asked, waits } = hostStoring(["org_0"], (orgId, request) => {
        calls += 1;
        return calls === 1 ? failure(request) : stored(orgId, 1);
      });

      expect(await read()).toEqual({ org_0: whole });
      expect(asked()).toBe(2);
      expect(waits).toEqual([500]);
    });

    const total = (waits: number[]) => waits.reduce((sum, ms) => sum + ms, 0);
    const LONGEST_WAIT_MS = 6000;

    it("gives up on one org, and keeps its delivered minutes and the other orgs whole", async () => {
      const { read, asked, waits } = hostStoring(orgs(7), (orgId) =>
        orgId === "org_2" ? refusal(500) : stored(orgId, 1),
      );

      expect(await read()).toEqual({
        ...Object.fromEntries(orgs(7).map((orgId) => [orgId, whole])),
        org_2: unstored,
      });
      expect(asked("org_2")).toBe(2);
      expect(asked()).toBe(8);
      expect(waits).toEqual([500]);
    });

    it("stops once three orgs have failed after their retry", async () => {
      const { read, asked, waits } = hostStoring(orgs(1000), () => refusal(503));

      expect(await read()).toEqual(
        Object.fromEntries(orgs(1000).map((orgId) => [orgId, unstored])),
      );
      expect(asked()).toBeLessThanOrEqual(15);
      expect(total(waits)).toBeGreaterThan(0);
      expect(total(waits)).toBeLessThanOrEqual(LONGEST_WAIT_MS);
    });

    it("waits no longer for more orgs when every org fails once and then answers", async () => {
      const failed = new Set<string>();
      const { read, waits } = hostStoring(orgs(1000), (orgId) => {
        if (failed.has(orgId)) {
          return stored(orgId, 1);
        }
        failed.add(orgId);
        return refusal(502);
      });

      const usage = await read();

      expect(usage.org_0).toEqual(whole);
      expect(usage.org_999).toEqual(unstored);
      expect(total(waits)).toBeLessThanOrEqual(LONGEST_WAIT_MS);
    });

    it.each([
      ["a 429 that asks for a long wait", () => rateLimited("60")],
      ["a 429 that asks for 3 seconds", () => rateLimited("3")],
      ["a 429 with no retry-after", () => refusal(429)],
      ["a 429 with a retry-after it cannot read", () => rateLimited("soon")],
      ["a 401", () => refusal(401)],
      ["a 403", () => refusal(403)],
    ])("stops at once, without a wait, on %s", async (_, failure) => {
      const { read, asked, waits } = hostStoring(orgs(1000), (orgId) =>
        orgId === "org_0" ? stored(orgId, 1) : failure(),
      );

      expect(await read()).toEqual({
        ...Object.fromEntries(orgs(1000).map((orgId) => [orgId, unstored])),
        org_0: whole,
      });
      expect(asked()).toBeLessThanOrEqual(6);
      expect(asked("org_1")).toBe(1);
      expect(waits).toEqual([]);
    });

    it("waits out a 429 of up to two seconds once, for every call in flight", async () => {
      let calls = 0;
      const { read, asked, waits } = hostStoring(orgs(7), (orgId) => {
        calls += 1;
        return calls <= 5 ? rateLimited("2") : stored(orgId, 1);
      });

      expect(await read()).toEqual(Object.fromEntries(orgs(7).map((orgId) => [orgId, whole])));
      expect(asked()).toBe(12);
      expect(waits).toEqual([2000]);
    });

    it("stops on a 429 that comes after the wait", async () => {
      const { read, asked, waits } = hostStoring(orgs(1000), () => rateLimited("1"));

      expect(await read()).toEqual(
        Object.fromEntries(orgs(1000).map((orgId) => [orgId, unstored])),
      );
      expect(asked()).toBeLessThanOrEqual(10);
      expect(waits).toEqual([1000]);
    });

    it("asks for 600 orgs without a wait when every call answers", async () => {
      const { read, asked, waits } = hostStoring(orgs(600), (orgId) => stored(orgId, 1));

      expect(await read()).toEqual(Object.fromEntries(orgs(600).map((orgId) => [orgId, whole])));
      expect(asked()).toBe(600);
      expect(waits).toEqual([]);
    });

    it("makes at most 600 storage requests, and keeps the delivered minutes of the rest", async () => {
      const { read, asked } = hostStoring(orgs(1000), (orgId) => stored(orgId, 1));

      expect(await read()).toEqual(
        Object.fromEntries(orgs(1000).map((orgId, i) => [orgId, i < 600 ? whole : unstored])),
      );
      expect(asked()).toBe(600);
    });

    it("counts retries among the 600 requests", async () => {
      const failing = new Set(["org_3", "org_400"]);
      const { read, asked } = hostStoring(orgs(1000), (orgId) =>
        failing.delete(orgId) ? refusal(503) : stored(orgId, 1),
      );

      const usage = await read();

      expect(asked()).toBe(600);
      expect(Object.values(usage).filter(({ storedSeconds }) => storedSeconds === 60)).toHaveLength(
        598,
      );
    });

    it("starts no storage request once 120 seconds of the call have passed", async () => {
      let elapsed = 0;
      const startedAt: number[] = [];
      const { read, asked } = hostStoring(
        orgs(100),
        (orgId) => {
          startedAt.push(elapsed);
          elapsed += 3000;
          return stored(orgId, 1);
        },
        { now: () => new Date(NOW.getTime() + elapsed) },
      );

      const usage = await read();

      expect(Math.max(...startedAt)).toBe(120000);
      expect(asked()).toBe(41);
      expect(usage.org_40).toEqual(whole);
      expect(usage.org_41).toEqual(unstored);
      expect(usage.org_99).toEqual(unstored);
    });

    it("does not retry once 120 seconds of the call have passed", async () => {
      let elapsed = 0;
      const { read, asked } = hostStoring(
        ["org_0"],
        () => {
          elapsed = 120001;
          return refusal(503);
        },
        { now: () => new Date(NOW.getTime() + elapsed) },
      );

      expect(await read()).toEqual({ org_0: unstored });
      expect(asked()).toBe(1);
    });

    it("has at most five storage calls in flight, retries included", async () => {
      let inFlight = 0;
      let most = 0;
      const failing = new Set(["org_1", "org_2", "org_7", "org_12"]);
      const { read } = hostStoring(orgs(23), async (orgId) => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight -= 1;
        return failing.delete(orgId) ? refusal(502) : stored(orgId, 1);
      });

      expect(await read()).toEqual(Object.fromEntries(orgs(23).map((orgId) => [orgId, whole])));
      expect(most).toBe(5);
    });

    it("still fails when the analytics query fails twice", async () => {
      const { host, requests, waits } = hostAnswering(() => refusal(503));

      await expect(host.usage({ orgIds: ["org_1"], ...period })).rejects.toThrow(/503/);
      expect(requests).toHaveLength(2);
      expect(waits).toEqual([500]);
    });

    const analyticsFailures: [string, Answer, number][] = [
      ...failures.map(([name, failure]): [string, Answer, number] => [name, failure, 500]),
      ["errors in a 200", () => Response.json({ data: null, errors: [{ message: "busy" }] }), 500],
      ["a 429", () => refusal(429), 1000],
      ["a 429 with a retry-after", () => rateLimited("3"), 3000],
      ["a 429 that asks for a long wait", () => rateLimited("300"), 5000],
    ];

    it.each(analyticsFailures)(
      "asks the analytics query once more after %s",
      async (_, failure, wait) => {
        let queries = 0;
        const { host, requests, waits } = hostAnswering(
          (request) => {
            if (request.method === "GET") {
              return stored("org_0", 1);
            }
            queries += 1;
            return queries === 1
              ? failure(request)
              : views([{ creator: "org_0", minutesViewed: 10 }]);
          },
          {},
          { requestTimeoutMs: 20 },
        );

        expect(await host.usage({ orgIds: ["org_0"], ...period })).toEqual({ org_0: whole });
        expect(requests.map(({ method }) => method)).toEqual(["POST", "POST", "GET"]);
        expect(waits).toEqual([wait]);
      },
    );

    it("counts both analytics queries in the 120 seconds", async () => {
      let elapsed = 0;
      const { host, requests } = hostAnswering(
        (request) => {
          elapsed += 61_000;
          return elapsed === 61_000
            ? refusal(503)
            : request.method === "POST"
              ? views([{ creator: "org_0", minutesViewed: 10 }])
              : stored("org_0", 1);
        },
        {},
        { now: () => new Date(NOW.getTime() + elapsed) },
      );

      expect(await host.usage({ orgIds: ["org_0"], ...period })).toEqual({ org_0: unstored });
      expect(requests).toHaveLength(2);
    });
  });
});
