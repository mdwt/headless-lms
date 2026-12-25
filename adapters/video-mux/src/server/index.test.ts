import { createHmac, createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  CONTRACT_UPLOAD,
  videoHostContract,
  type VideoHostContractHarness,
} from "@headless-lms/core/shared/video-host-contract";
import { InvalidVideoNotificationError, type HostedVideo } from "@headless-lms/core/types";
import { MuxVideoHost, type MuxConfig } from "./index.js";

const BASE = "https://api.mux.test";
const NOW = new Date("2026-03-02T12:00:00.000Z");
const NOW_SECONDS = NOW.getTime() / 1000;
const SECRET = "whsec_test";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const CONFIG: MuxConfig = {
  tokenId: "token-id",
  tokenSecret: "token-secret",
  signingKeyId: "key_1",
  signingKey: Buffer.from(privateKey).toString("base64"),
  webhookSecret: SECRET,
  apiBaseUrl: BASE,
};

interface Call {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

interface Reply {
  status?: number;
  body?: unknown;
}

function fakeFetch(answer: (call: Call) => Reply) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      url: new URL(String(input)),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const { status = 200, body } = answer(call);
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const NOT_FOUND: Reply = {
  status: 404,
  body: { error: { type: "not_found", messages: ["Not found"] } },
};

interface Upload {
  id: string;
  status: string;
  asset_id?: string;
  error?: { type: string; message: string };
}

interface Asset {
  id: string;
  status: string;
  duration?: number;
  playback_ids?: { id: string; policy: string }[];
  errors?: { type: string; messages: string[] };
}

function fakeMux(seed: { uploads?: Upload[]; assets?: Asset[] } = {}) {
  const uploads = new Map((seed.uploads ?? []).map((u) => [u.id, u]));
  const assets = new Map((seed.assets ?? []).map((a) => [a.id, a]));
  const { fetch, calls } = fakeFetch(({ method, url }) => {
    const [, , , collection, id, action] = url.pathname.split("/");
    if (collection === "uploads") {
      if (method === "POST" && !id) {
        const upload: Upload = { id: `up_${uploads.size + 1}`, status: "waiting" };
        uploads.set(upload.id, upload);
        return {
          status: 201,
          body: {
            data: {
              ...upload,
              timeout: 86400,
              cors_origin: "*",
              url: `https://storage.mux.test/${upload.id}?token=abc`,
            },
          },
        };
      }
      const upload = uploads.get(id ?? "");
      if (!upload) {
        return NOT_FOUND;
      }
      if (method === "PUT" && action === "cancel") {
        if (upload.status !== "waiting") {
          return { status: 403, body: { error: { type: "forbidden", messages: ["Too late"] } } };
        }
        upload.status = "cancelled";
      }
      return { body: { data: { ...upload } } };
    }
    const asset = assets.get(id ?? "");
    if (!asset) {
      return NOT_FOUND;
    }
    if (method === "DELETE") {
      assets.delete(asset.id);
      return { status: 204 };
    }
    return { body: { data: { ...asset } } };
  });
  return { fetch, calls, uploads, assets };
}

function hostFor(provider: { fetch: typeof globalThis.fetch }, config: Partial<MuxConfig> = {}) {
  return new MuxVideoHost({ ...CONFIG, ...config }, { fetch: provider.fetch, now: () => NOW });
}

function video(key: string): HostedVideo {
  return { orgId: "org_1", assetId: "asset_1", key };
}

const SIGNED = [{ id: "pb_1", policy: "signed" }];

function setup(): VideoHostContractHarness {
  const mux = fakeMux();
  const assetOf = (key: string) => mux.assets.get(key.split(":")[1] ?? "")!;
  return {
    host: hostFor(mux),
    provider: {
      receiveUpload(key) {
        const upload = mux.uploads.get(key.slice("upload:".length))!;
        const asset: Asset = { id: `as_${upload.id}`, status: "preparing", playback_ids: SIGNED };
        mux.assets.set(asset.id, asset);
        upload.status = "asset_created";
        upload.asset_id = asset.id;
      },
      finishProcessing(key, durationSeconds) {
        Object.assign(assetOf(key), { status: "ready", duration: durationSeconds });
      },
      failProcessing(key, reason) {
        Object.assign(assetOf(key), {
          status: "errored",
          errors: { type: "invalid_input", messages: [reason] },
        });
      },
      holds(key) {
        const [kind, id = ""] = key.split(":");
        if (kind === "asset") {
          return mux.assets.has(id);
        }
        const upload = mux.uploads.get(id);
        return upload?.asset_id ? mux.assets.has(upload.asset_id) : upload?.status === "waiting";
      },
      calls: () => mux.calls.length,
    },
    expects: { delivery: "hls", processes: true, downloadable: false, replacesKey: true },
  };
}

describe("VideoHost contract", () => {
  for (const c of videoHostContract(setup)) {
    it(c.name, c.run);
  }
});

describe("MuxVideoHost", () => {
  it("is the mux host and hands out no download", () => {
    const host = hostFor(fakeMux());
    expect(host.id).toBe("mux");
    expect("download" in host).toBe(false);
  });

  it("rejects a signing key that is not a base64-encoded PEM and keeps it out of the error", () => {
    for (const signingKey of [privateKey, Buffer.from("not a key").toString("base64"), ""]) {
      let error: Error | undefined;
      try {
        hostFor(fakeMux(), { signingKey });
      } catch (cause) {
        error = cause as Error;
      }
      expect(error?.message).toBe("Mux signingKey must be the base64-encoded PEM private key");
      expect(error?.cause).toBeUndefined();
    }
  });

  it("rejects an upload expiry that is not an integer from 60 to 604800", () => {
    for (const uploadExpirySeconds of [Number.NaN, 59, 604801, 3600.5]) {
      expect(() => hostFor(fakeMux(), { uploadExpirySeconds })).toThrow(/uploadExpirySeconds/);
    }
    for (const uploadExpirySeconds of [60, 604800]) {
      expect(() => hostFor(fakeMux(), { uploadExpirySeconds })).not.toThrow();
    }
  });

  it("createUpload creates a direct upload tagged with the org and the asset", async () => {
    const mux = fakeMux();
    const plan = await hostFor(mux).createUpload(CONTRACT_UPLOAD);

    expect(mux.calls).toHaveLength(1);
    const [call] = mux.calls;
    expect(call!.method).toBe("POST");
    expect(call!.url.href).toBe(`${BASE}/video/v1/uploads`);
    expect(call!.headers.Authorization).toBe(
      `Basic ${Buffer.from("token-id:token-secret").toString("base64")}`,
    );
    expect(call!.headers["Content-Type"]).toBe("application/json");
    expect(call!.body).toEqual({
      cors_origin: "*",
      timeout: 86400,
      new_asset_settings: {
        playback_policies: ["signed"],
        passthrough: "org_1:asset_1",
        meta: { creator_id: "org_1", external_id: "asset_1" },
      },
    });
    expect(plan).toEqual({
      key: "upload:up_1",
      upload: {
        protocol: "chunked-put",
        url: "https://storage.mux.test/up_1?token=abc",
        chunkSize: 16777216,
        expiresInSeconds: 86400,
      },
    });
  });

  it("createUpload sends the configured origin and expiry", async () => {
    const mux = fakeMux();
    const host = hostFor(mux, {
      corsOrigin: "https://admin.example.com",
      uploadExpirySeconds: 3600,
    });
    const plan = await host.createUpload(CONTRACT_UPLOAD);
    expect(mux.calls[0]!.body).toMatchObject({
      cors_origin: "https://admin.example.com",
      timeout: 3600,
    });
    expect(plan.upload.expiresInSeconds).toBe(3600);
  });

  it("calls api.mux.com unless another base url is given", async () => {
    const mux = fakeMux();
    await hostFor(mux, { apiBaseUrl: undefined }).createUpload(CONTRACT_UPLOAD);
    expect(mux.calls[0]!.url.href).toBe("https://api.mux.com/video/v1/uploads");
  });

  it("throws the status and the message Mux answers", async () => {
    const provider = fakeFetch(() => ({
      status: 401,
      body: { error: { type: "unauthorized", messages: ["Unauthorized request"] } },
    }));
    const host = hostFor(provider);
    await expect(host.createUpload(CONTRACT_UPLOAD)).rejects.toThrow(/401.*Unauthorized request/);
    await expect(host.status(video("asset:as_1:pb_1"))).rejects.toThrow(/401/);
    await expect(host.remove("asset:as_1:pb_1")).rejects.toThrow(/401/);
  });

  it("maps each upload state", async () => {
    const mux = fakeMux({
      uploads: [
        { id: "waiting", status: "waiting" },
        {
          id: "errored",
          status: "errored",
          error: { type: "invalid_input", message: "Bad file" },
        },
        { id: "cancelled", status: "cancelled" },
        { id: "timed_out", status: "timed_out" },
        { id: "created", status: "asset_created", asset_id: "as_1" },
      ],
      assets: [{ id: "as_1", status: "preparing", playback_ids: SIGNED }],
    });
    const host = hostFor(mux);

    expect(await host.uploaded(video("upload:waiting"))).toEqual({ state: "awaiting-upload" });
    expect(await host.uploaded(video("upload:errored"))).toEqual({
      state: "failed",
      stage: "upload",
      reason: "Bad file",
      code: "invalid_input",
    });
    for (const id of ["cancelled", "timed_out"]) {
      expect(await host.status(video(`upload:${id}`))).toEqual({
        state: "failed",
        stage: "upload",
        reason: expect.stringMatching(/\S/),
      });
    }
    expect(await host.uploaded(video("upload:created"))).toEqual({
      state: "processing",
      key: "asset:as_1:pb_1",
    });
    expect(mux.calls.slice(-2).map((c) => c.url.pathname)).toEqual([
      "/video/v1/uploads/created",
      "/video/v1/assets/as_1",
    ]);
  });

  it("answers missing for an upload Mux no longer has", async () => {
    expect(await hostFor(fakeMux()).uploaded(video("upload:gone"))).toEqual({
      state: "failed",
      stage: "missing",
      reason: expect.stringMatching(/\S/),
    });
  });

  it("maps each asset state and carries the asset key", async () => {
    const mux = fakeMux({
      assets: [
        {
          id: "preparing",
          status: "preparing",
          playback_ids: [{ id: "pb_public", policy: "public" }, ...SIGNED],
        },
        { id: "ready", status: "ready", duration: 780, playback_ids: SIGNED },
        {
          id: "errored",
          status: "errored",
          errors: { type: "invalid_input", messages: ["No video track.", "Try another file."] },
        },
      ],
    });
    const host = hostFor(mux);

    expect(await host.status(video("asset:preparing:pb_1"))).toEqual({
      state: "processing",
      key: "asset:preparing:pb_1",
    });
    expect(await host.status(video("asset:ready:pb_1"))).toEqual({
      state: "ready",
      key: "asset:ready:pb_1",
      durationSeconds: 780,
    });
    expect(await host.status(video("asset:errored:pb_1"))).toEqual({
      state: "failed",
      stage: "processing",
      reason: "No video track. Try another file.",
      code: "invalid_input",
    });
    expect(await host.status(video("asset:gone:pb_1"))).toEqual({
      state: "failed",
      stage: "missing",
      reason: expect.stringMatching(/\S/),
    });
  });

  it("playback signs an RS256 token for the playback id", async () => {
    const mux = fakeMux();
    const playback = await hostFor(mux).playback("asset:as_1:pb_1", {
      expiresInSeconds: 21600,
      filename: "lesson-1.mp4",
    });

    const url = new URL(playback.url);
    const token = url.searchParams.get("token")!;
    expect(playback.delivery).toBe("hls");
    expect(playback.url).toBe(`https://stream.mux.com/pb_1.m3u8?token=${token}`);

    const [header, payload, signature] = token.split(".");
    const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    expect(decode(header!)).toEqual({ alg: "RS256", kid: "key_1" });
    expect(decode(payload!)).toEqual({ sub: "pb_1", aud: "v", exp: NOW_SECONDS + 21600 });
    expect(
      createVerify("RSA-SHA256")
        .update(`${header}.${payload}`)
        .verify(publicKey, signature!, "base64url"),
    ).toBe(true);
    expect(mux.calls).toHaveLength(0);
  });

  it("playback refuses a video that has no asset yet", async () => {
    await expect(
      hostFor(fakeMux()).playback("upload:up_1", { expiresInSeconds: 60 }),
    ).rejects.toThrow(/upload:up_1/);
  });

  it("remove deletes the asset of an asset key", async () => {
    const mux = fakeMux({ assets: [{ id: "as_1", status: "ready" }] });
    await hostFor(mux).remove("asset:as_1:pb_1");
    expect(mux.calls.map((c) => `${c.method} ${c.url.href}`)).toEqual([
      `DELETE ${BASE}/video/v1/assets/as_1`,
    ]);
  });

  it("remove of an upload key deletes the asset Mux already made, else cancels the upload", async () => {
    const made = fakeMux({
      uploads: [{ id: "up_1", status: "asset_created", asset_id: "as_1" }],
      assets: [{ id: "as_1", status: "preparing" }],
    });
    await hostFor(made).remove("upload:up_1");
    expect(made.calls.map((c) => `${c.method} ${c.url.href}`)).toEqual([
      `GET ${BASE}/video/v1/uploads/up_1`,
      `DELETE ${BASE}/video/v1/assets/as_1`,
    ]);

    const waiting = fakeMux({ uploads: [{ id: "up_1", status: "waiting" }] });
    await hostFor(waiting).remove("upload:up_1");
    expect(waiting.calls.map((c) => `${c.method} ${c.url.href}`)).toEqual([
      `GET ${BASE}/video/v1/uploads/up_1`,
      `PUT ${BASE}/video/v1/uploads/up_1/cancel`,
    ]);
  });

  it("remove of an ended or unknown upload succeeds without cancelling", async () => {
    const mux = fakeMux({ uploads: [{ id: "up_1", status: "timed_out" }] });
    const host = hostFor(mux);
    await host.remove("upload:up_1");
    await host.remove("upload:gone");
    expect(mux.calls.map((c) => c.method)).toEqual(["GET", "GET"]);
  });

  it("remove deletes the asset Mux makes between the read and the cancel", async () => {
    let reads = 0;
    const provider = fakeFetch(({ method }) => {
      if (method === "PUT") {
        return { status: 403, body: { error: { type: "forbidden", messages: ["Too late"] } } };
      }
      if (method === "DELETE") {
        return { status: 204 };
      }
      reads += 1;
      const data =
        reads === 1
          ? { id: "up_1", status: "waiting" }
          : { id: "up_1", status: "asset_created", asset_id: "as_1" };
      return { body: { data } };
    });
    await hostFor(provider).remove("upload:up_1");
    expect(provider.calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      "GET /video/v1/uploads/up_1",
      "PUT /video/v1/uploads/up_1/cancel",
      "GET /video/v1/uploads/up_1",
      "DELETE /video/v1/assets/as_1",
    ]);
  });
});

function signed(event: unknown, options: { secret?: string; timestamp?: number } = {}) {
  const raw = typeof event === "string" ? event : JSON.stringify(event);
  const timestamp = options.timestamp ?? NOW_SECONDS;
  const signature = createHmac("sha256", options.secret ?? SECRET)
    .update(`${timestamp}.${raw}`)
    .digest("hex");
  return {
    headers: { "mux-signature": `t=${timestamp},v1=${signature}` },
    rawBody: Buffer.from(raw),
  };
}

function assetEvent(type: string, passthrough: string | undefined = "org_1:asset_1") {
  return { type, object: { type: "asset", id: "as_1" }, data: { id: "as_1", passthrough } };
}

function uploadEvent(type: string) {
  return { type, object: { type: "upload", id: "up_1" }, data: { id: "up_1" } };
}

async function rejection(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(InvalidVideoNotificationError);
  return (error as InvalidVideoNotificationError).reason;
}

describe("MuxVideoHost check", () => {
  function checking(answer: (url: string) => Response) {
    const asked: string[] = [];
    const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      asked.push(`${init?.method ?? "GET"} ${url}`);
      return answer(url);
    });
    const sleep = vi.fn(async () => {});
    const host = new MuxVideoHost(CONFIG, { fetch, now: () => NOW, sleep });
    return { host, asked, sleep };
  }
  const muxError = (status: number, message: string) =>
    Response.json({ error: { type: "error", messages: [message] } }, { status });
  const ok = () => Response.json({ data: [] });

  it("passes when the token lists assets and reads the signing key", async () => {
    const { host, asked } = checking(() => ok());

    await expect(host.check()).resolves.toEqual({ unchecked: [] });

    expect(asked).toEqual([
      `GET ${BASE}/video/v1/assets?limit=1`,
      `GET ${BASE}/system/v1/signing-keys/key_1`,
    ]);
  });

  it("fails when the token cannot list assets", async () => {
    const { host } = checking(() => muxError(401, "Unauthorized request"));

    await expect(host.check()).rejects.toThrow(
      "Mux answered 401 to a list of the assets, so the access token is wrong: Unauthorized request",
    );
  });

  it("fails when the signing key does not exist", async () => {
    const { host } = checking((url) =>
      url.includes("signing-keys") ? muxError(404, "Not found") : ok(),
    );

    await expect(host.check()).rejects.toThrow(
      "Mux answered 404 to a read of the signing key key_1, so every playback link would be refused. Set MUX_SIGNING_KEY_ID to the id of a signing key of the environment: Not found",
    );
  });

  it.each([401, 403])(
    "passes with what it could not check when the token may not read signing keys (%d)",
    async (status) => {
      const { host } = checking((url) =>
        url.includes("signing-keys") ? muxError(status, "Forbidden") : ok(),
      );

      await expect(host.check()).resolves.toEqual({
        unchecked: [
          `Mux answered ${status} to a read of the signing key key_1: the access token has no System read permission, so whether the key exists was not checked`,
        ],
      });
    },
  );

  it("passes with what it could not check when Mux does not answer", async () => {
    const { host, asked } = checking(() => {
      throw new TypeError("fetch failed");
    });

    await expect(host.check()).resolves.toEqual({
      unchecked: ["Mux could not be asked whether the access token works: fetch failed"],
    });
    expect(asked).toHaveLength(3);
  });

  it("asks again after a server error", async () => {
    const answers = [muxError(503, "Down"), ok(), ok()];
    const { host, asked } = checking(() => answers.shift()!);

    await expect(host.check()).resolves.toEqual({ unchecked: [] });

    expect(asked).toHaveLength(3);
  });
});

describe("MuxVideoHost notifications", () => {
  const notify = hostFor(fakeMux()).notification!;

  it("has no notification without a webhook secret", () => {
    expect(hostFor(fakeMux(), { webhookSecret: undefined }).notification).toBeUndefined();
  });

  it("names the org and the asset of a signed asset event", async () => {
    expect(await notify(signed(assetEvent("video.asset.ready")))).toEqual({
      orgId: "org_1",
      assetId: "asset_1",
    });
  });

  it("accepts the signature of Mux's own published example, and only within its body", async () => {
    const { notification } = new MuxVideoHost(
      { ...CONFIG, webhookSecret: "SuperSecret123" },
      { now: () => new Date(1565125718 * 1000) },
    );
    const request = (body: string) => ({
      headers: {
        "mux-signature":
          "t=1565125718,v1=854ece4c22acef7c66b57d4e504153bc512595e8e9c772ece2a68150548c19a7",
      },
      rawBody: Buffer.from(body),
    });
    await expect(notification!(request('{"test":"body"}'))).rejects.toMatchObject({
      reason: "malformed",
    });
    await expect(notification!(request('{"test":"other"}'))).rejects.toMatchObject({
      reason: "signature",
    });
  });

  it("names the key of an upload event", async () => {
    expect(await notify(signed(uploadEvent("video.upload.asset_created")))).toEqual({
      key: "upload:up_1",
    });
  });

  it("handles the six event types and no other", async () => {
    for (const type of ["video.asset.ready", "video.asset.errored", "video.asset.deleted"]) {
      expect(await notify(signed(assetEvent(type)))).toEqual({
        orgId: "org_1",
        assetId: "asset_1",
      });
    }
    for (const type of [
      "video.upload.asset_created",
      "video.upload.errored",
      "video.upload.cancelled",
    ]) {
      expect(await notify(signed(uploadEvent(type)))).toEqual({ key: "upload:up_1" });
    }
    expect(await notify(signed(assetEvent("video.asset.created")))).toBeNull();
    expect(await notify(signed(uploadEvent("video.upload.created")))).toBeNull();
  });

  it("answers null for an asset the LMS did not create", async () => {
    for (const passthrough of [undefined, "", "elsewhere", ":asset_1", "org_1:"]) {
      const event = { type: "video.asset.ready", data: { id: "as_1", passthrough } };
      expect(await notify(signed(event))).toBeNull();
    }
  });

  it("accepts any of several signatures", async () => {
    const request = signed(assetEvent("video.asset.ready"));
    const header = request.headers["mux-signature"].replace(",v1=", ",v1=00,v1=");
    expect(await notify({ ...request, headers: { "mux-signature": header } })).toEqual({
      orgId: "org_1",
      assetId: "asset_1",
    });
  });

  it("rejects a bad signature", async () => {
    const event = assetEvent("video.asset.ready");
    const request = signed(event);
    expect(await rejection(notify(signed(event, { secret: "other" })))).toBe("signature");
    expect(await rejection(notify({ ...request, headers: {} }))).toBe("signature");
    expect(await rejection(notify({ ...request, headers: { "mux-signature": "nonsense" } }))).toBe(
      "signature",
    );
    expect(await rejection(notify({ ...request, rawBody: Buffer.from("{}") }))).toBe("signature");
  });

  it("rejects a timestamp more than five minutes from now", async () => {
    const event = assetEvent("video.asset.ready");
    for (const offset of [-301, 301]) {
      const request = signed(event, { timestamp: NOW_SECONDS + offset });
      expect(await rejection(notify(request))).toBe("signature");
    }
    for (const offset of [-300, 300]) {
      const request = signed(event, { timestamp: NOW_SECONDS + offset });
      expect(await notify(request)).not.toBeNull();
    }
  });

  it("rejects a body it cannot read", async () => {
    for (const body of [
      "not json",
      "null",
      "[]",
      "{}",
      '{"type":"video.asset.ready"}',
      '{"type":"video.upload.errored","data":{}}',
    ]) {
      expect(await rejection(notify(signed(body)))).toBe("malformed");
    }
  });
});

describe("MuxVideoHost usage", () => {
  const PERIOD = {
    from: new Date("2026-03-01T00:00:00.000Z"),
    to: new Date("2026-03-02T00:00:00.000Z"),
  };

  function item(passthrough: string | undefined, delivered: number) {
    return {
      asset_id: "as",
      asset_state: "ready",
      asset_duration: 780,
      asset_resolution_tier: "1080p",
      created_at: "1767000000",
      passthrough,
      delivered_seconds: delivered,
    };
  }

  it("usage reads every page once and sums by the org in passthrough", async () => {
    const pages = [
      [item("org_1:asset_1", 300), item("org_1:asset_2", 300)],
      [item("org_2:asset_9", 60), item(undefined, 45)],
      [],
    ];
    const provider = fakeFetch(({ url }) => {
      const page = Number(url.searchParams.get("page"));
      return { body: { data: pages[page - 1], limit: 2, page, timeframe: [] } };
    });

    const usage = await hostFor(provider).usage({ orgIds: ["org_1"], ...PERIOD });

    expect(usage).toEqual({
      org_1: { deliveredSeconds: 600, storedSeconds: null, storedBytes: null },
    });
    expect(provider.calls.map((c) => c.url.searchParams.get("page"))).toEqual(["1", "2", "3"]);
    const [call] = provider.calls;
    expect(call!.method).toBe("GET");
    expect(call!.url.origin + call!.url.pathname).toBe(`${BASE}/video/v1/delivery-usage`);
    expect(call!.url.searchParams.getAll("timeframe[]")).toEqual([
      String(PERIOD.from.getTime() / 1000),
      String(PERIOD.to.getTime() / 1000),
    ]);
    expect(call!.url.searchParams.get("limit")).toBe("100");
  });

  it("stops at a short page and answers zero for an org with no delivery", async () => {
    const provider = fakeFetch(() => ({
      body: { data: [item("org_2:asset_9", 60)], limit: 100, page: 1, timeframe: [] },
    }));
    const usage = await hostFor(provider).usage({ orgIds: ["org_1", "org_2"], ...PERIOD });
    expect(provider.calls).toHaveLength(1);
    expect(usage).toEqual({
      org_1: { deliveredSeconds: 0, storedSeconds: null, storedBytes: null },
      org_2: { deliveredSeconds: 60, storedSeconds: null, storedBytes: null },
    });
  });
});

function silentFetch(headersFirst = false) {
  const signals: AbortSignal[] = [];
  const fetch = ((_input: unknown, init?: RequestInit) => {
    const signal = init?.signal;
    if (signal) {
      signals.push(signal);
    }
    const aborted = new Promise<never>((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason));
    });
    if (!headersFirst) {
      return aborted;
    }
    return Promise.resolve({ status: 200, ok: true, text: () => aborted } as unknown as Response);
  }) as typeof globalThis.fetch;
  return { fetch, signals };
}

function impatient(provider: { fetch: typeof globalThis.fetch }) {
  return new MuxVideoHost(CONFIG, {
    fetch: provider.fetch,
    now: () => NOW,
    sleep: async () => {},
    requestTimeoutMs: 20,
  });
}

describe("MuxVideoHost request timeout", () => {
  const timedOut = (operation: string) => `Mux did not answer in 0.02 s: ${operation}`;

  it("gives up a request that is never answered and names the operation", async () => {
    const host = impatient(silentFetch());
    await expect(host.createUpload(CONTRACT_UPLOAD)).rejects.toThrow(timedOut("create upload"));
    await expect(host.status(video("upload:up_1"))).rejects.toThrow(timedOut("read upload"));
    await expect(host.status(video("asset:as_1:pb_1"))).rejects.toThrow(timedOut("read asset"));
    await expect(host.remove("asset:as_1:pb_1")).rejects.toThrow(timedOut("delete asset"));
    await expect(host.remove("upload:up_1")).rejects.toThrow(timedOut("read upload"));
    await expect(host.usage({ orgIds: ["org_1"], from: NOW, to: NOW })).rejects.toThrow(
      timedOut("read delivery usage"),
    );
  });

  it("gives up an answer whose body never ends", async () => {
    const host = impatient(silentFetch(true));
    await expect(host.status(video("asset:as_1:pb_1"))).rejects.toThrow(timedOut("read asset"));
  });

  it("names the cancel that is never answered", async () => {
    const silent = silentFetch();
    const provider = fakeMux({ uploads: [{ id: "up_1", status: "waiting" }] });
    const fetch = ((input: string, init?: RequestInit) =>
      (init?.method === "PUT" ? silent : provider).fetch(input, init)) as typeof globalThis.fetch;
    await expect(impatient({ fetch }).remove("upload:up_1")).rejects.toThrow(
      timedOut("cancel upload"),
    );
  });

  it("puts no secret in the message", async () => {
    const error = await impatient(silentFetch())
      .createUpload(CONTRACT_UPLOAD)
      .then(
        () => undefined,
        (cause: Error) => cause,
      );
    expect(error?.message).toBe(timedOut("create upload"));
    expect(error?.cause).toBeUndefined();
    for (const secret of [
      CONFIG.tokenId,
      CONFIG.tokenSecret,
      Buffer.from(`${CONFIG.tokenId}:${CONFIG.tokenSecret}`).toString("base64"),
      CONFIG.signingKey,
      SECRET,
    ]) {
      expect(`${error?.message}${error?.stack}`).not.toContain(secret);
    }
  });

  it("allows each request ten seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const mux = fakeMux();
    await hostFor(mux).createUpload(CONTRACT_UPLOAD);
    expect(timeout.mock.calls).toEqual([[10_000]]);
    timeout.mockRestore();
  });
});

describe("MuxVideoHost failures", () => {
  const failing = (answer: () => Promise<Response>) =>
    hostFor({ fetch: answer as typeof globalThis.fetch });
  const errorOf = (call: Promise<unknown>) =>
    call.then(
      () => undefined,
      (thrown: Error) => thrown,
    );

  it("names the operation and the reason of a lost connection", async () => {
    const refused = (address: string) => new Error(`connect ECONNREFUSED ${address}`);
    for (const [cause, reason] of [
      [
        new TypeError("fetch failed", { cause: refused("127.0.0.1:1") }),
        "connect ECONNREFUSED 127.0.0.1:1",
      ],
      [
        new TypeError("fetch failed", {
          cause: new AggregateError([refused("::1:1"), refused("127.0.0.1:1")]),
        }),
        "connect ECONNREFUSED ::1:1; connect ECONNREFUSED 127.0.0.1:1",
      ],
      [new TypeError("fetch failed"), "fetch failed"],
    ] as const) {
      const host = failing(() => Promise.reject(cause));
      const reading = await errorOf(host.status(video("asset:as_1:pb_1")));
      expect(reading?.message).toBe(`Mux could not be reached for read asset: ${reason}`);
      expect(reading?.cause).toBe(cause);
      const creating = await errorOf(host.createUpload(CONTRACT_UPLOAD));
      expect(creating?.message).toBe(`Mux could not be reached for create upload: ${reason}`);
      expect(creating?.message).not.toContain(CONFIG.tokenSecret);
    }
  });

  it("names the operation of an answer that is cut off", async () => {
    const cut = new TypeError("terminated", { cause: new Error("other side closed") });
    const host = failing(async () =>
      Object.assign(new Response("{}"), { text: () => Promise.reject(cut) }),
    );
    await expect(host.status(video("asset:as_1:pb_1"))).rejects.toThrow(
      "Mux could not be reached for read asset: other side closed",
    );
  });

  it("names the operation of a 200 that is not JSON, without its text", async () => {
    const host = failing(async () => new Response('{"data":{"url":"https://signed.test/?token=x'));
    const error = await errorOf(host.createUpload(CONTRACT_UPLOAD));
    expect(error?.message).toBe("Mux answered 200 to create upload with a body that is not JSON");
    expect(error?.cause).toBeUndefined();
  });
});

describe("MuxVideoHost second tries", () => {
  type Step = { status: number; body?: string; retryAfter?: string } | Error;

  function scripted(steps: Step[]) {
    const lines: string[] = [];
    const waits: number[] = [];
    const host = new MuxVideoHost(CONFIG, {
      now: () => NOW,
      sleep: async (ms) => {
        waits.push(ms);
      },
      fetch: (async (input: string, init?: RequestInit) => {
        const step = steps[lines.length];
        lines.push(`${init?.method} ${new URL(input).pathname}`);
        if (!step) {
          throw new Error("no answer left");
        }
        if (step instanceof Error) {
          throw step;
        }
        const { status, body, retryAfter } = step;
        return new Response(body ?? null, {
          status,
          headers: retryAfter ? { "Retry-After": retryAfter } : {},
        });
      }) as typeof globalThis.fetch,
    });
    return { host, lines, waits };
  }

  const failures: [string, Step, number][] = [
    ["a 5xx", { status: 503 }, 1000],
    ["a 429", { status: 429 }, 1000],
    ["a 429 with a Retry-After", { status: 429, retryAfter: "3" }, 3000],
    ["a 429 that asks for a long wait", { status: 429, retryAfter: "3600" }, 5000],
    ["a lost connection", new TypeError("fetch failed"), 1000],
  ];
  const ASSET = "DELETE /video/v1/assets/as_1";
  const UPLOAD = "/video/v1/uploads/up_1";
  const upload = (fields: object) => JSON.stringify({ data: { id: "up_1", ...fields } });

  it.each(failures)("remove is tried once more after %s", async (_, failure, wait) => {
    for (const status of [204, 404]) {
      const { host, lines, waits } = scripted([failure, { status }]);
      await host.remove("asset:as_1:pb_1");
      expect(lines).toEqual([ASSET, ASSET]);
      expect(waits).toEqual([wait]);
    }
  });

  it("remove is tried once more after a request that is never answered", async () => {
    const silent = silentFetch();
    const provider = fakeMux({ assets: [{ id: "as_1", status: "ready" }] });
    let calls = 0;
    const fetch = ((input: string, init?: RequestInit) => {
      calls += 1;
      return (calls === 1 ? silent : provider).fetch(input, init);
    }) as typeof globalThis.fetch;
    await impatient({ fetch }).remove("asset:as_1:pb_1");
    expect(provider.assets.size).toBe(0);
  });

  it("remove of an upload key reads the upload again before its second try", async () => {
    const { host, lines } = scripted([
      { status: 200, body: upload({ status: "waiting" }) },
      { status: 502 },
      { status: 200, body: upload({ status: "asset_created", asset_id: "as_1" }) },
      { status: 204 },
    ]);
    await host.remove("upload:up_1");
    expect(lines).toEqual([`GET ${UPLOAD}`, `PUT ${UPLOAD}/cancel`, `GET ${UPLOAD}`, ASSET]);
  });

  it("remove fails when the second try fails too, and does not try a refusal again", async () => {
    const twice = scripted([{ status: 500 }, { status: 502, body: "bad gateway" }]);
    await expect(twice.host.remove("asset:as_1:pb_1")).rejects.toThrow(
      "Mux DELETE /video/v1/assets/as_1 answered 502: bad gateway",
    );
    expect(twice.lines).toHaveLength(2);

    const refused = scripted([{ status: 401, body: "no" }]);
    await expect(refused.host.remove("asset:as_1:pb_1")).rejects.toThrow("answered 401: no");
    expect(refused.waits).toEqual([]);
  });

  const page = (seconds: number, limit: number) => ({
    status: 200,
    body: JSON.stringify({
      data: [{ passthrough: "org_1:asset_1", delivered_seconds: seconds }],
      limit,
    }),
  });
  const read = (host: MuxVideoHost) => host.usage({ orgIds: ["org_1"], from: NOW, to: NOW });

  it.each<[string, Step, number]>([
    ...failures,
    ["a body that is not JSON", { status: 200, body: "<html>" }, 1000],
    ["an answer without a page", { status: 200, body: "{}" }, 1000],
  ])("usage reads each page once more after %s", async (_, failure, wait) => {
    const { host, lines, waits } = scripted([failure, page(10, 1), failure, page(5, 100)]);
    expect((await read(host)).org_1?.deliveredSeconds).toBe(15);
    expect(lines).toHaveLength(4);
    expect(waits).toEqual([wait, wait]);
  });

  it("usage fails when a page fails twice", async () => {
    const { host, lines } = scripted([page(10, 1), { status: 503 }, { status: 503 }]);
    await expect(read(host)).rejects.toThrow("answered 503");
    expect(lines).toHaveLength(3);
  });
});

describe("MuxVideoHost usage deadline", () => {
  function pagedUsage(minutesPerPage: number, pages: number) {
    let clock = NOW.getTime();
    const provider = fakeFetch(({ url }) => {
      clock += minutesPerPage * 60_000;
      const page = Number(url.searchParams.get("page"));
      const data = [{ passthrough: "org_1:asset_1", delivered_seconds: 10 }];
      return { body: { data: page <= pages ? data : [], limit: 1, page } };
    });
    const host = new MuxVideoHost(CONFIG, { fetch: provider.fetch, now: () => new Date(clock) });
    const run = () => host.usage({ orgIds: ["org_1"], from: NOW, to: NOW });
    return { run, calls: provider.calls };
  }

  it("throws and asks for no further page once ten minutes have passed", async () => {
    const { run, calls } = pagedUsage(5, 5);
    await expect(run()).rejects.toThrow(
      "Mux usage did not read every page within its deadline of 10 minutes",
    );
    expect(calls).toHaveLength(2);
  });

  it("starts no request in the last ten seconds of its ten minutes", async () => {
    for (const [spent, calls] of [
      [589_999, 2],
      [590_000, 1],
    ] as const) {
      let clock = NOW.getTime();
      const provider = fakeFetch(({ url }) => {
        clock += spent;
        const data = [{ passthrough: "org_1:asset_1", delivered_seconds: 10 }];
        return { body: { data, limit: url.searchParams.get("page") === "1" ? 1 : 100 } };
      });
      const host = new MuxVideoHost(CONFIG, { fetch: provider.fetch, now: () => new Date(clock) });
      const usage = host.usage({ orgIds: ["org_1"], from: NOW, to: NOW });
      await (calls === 2 ? usage : expect(usage).rejects.toThrow("deadline of 10 minutes"));
      expect(provider.calls).toHaveLength(calls);
    }
  });

  it("does not wait for a second try that could only start too late", async () => {
    let clock = NOW.getTime();
    const waits: number[] = [];
    const provider = fakeFetch(() => {
      clock += 589_000;
      return { status: 503 };
    });
    const host = new MuxVideoHost(CONFIG, {
      fetch: provider.fetch,
      now: () => new Date(clock),
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    await expect(host.usage({ orgIds: ["org_1"], from: NOW, to: NOW })).rejects.toThrow(
      "answered 503",
    );
    expect(provider.calls).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it("answers when the last page arrives past the deadline", async () => {
    let clock = NOW.getTime();
    const provider = fakeFetch(() => {
      clock += 11 * 60_000;
      const data = [{ passthrough: "org_1:asset_1", delivered_seconds: 10 }];
      return { body: { data, limit: 100, page: 1 } };
    });
    const host = new MuxVideoHost(CONFIG, { fetch: provider.fetch, now: () => new Date(clock) });
    const usage = await host.usage({ orgIds: ["org_1"], from: NOW, to: NOW });
    expect(usage.org_1?.deliveredSeconds).toBe(10);
  });
});
