import { createHash, createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { InvalidVideoNotificationError } from "@headless-lms/core/types";
import {
  CONTRACT_UPLOAD,
  videoHostContract,
  type VideoHostContractHarness,
} from "@headless-lms/core/shared/video-host-contract";
import { BunnyStreamVideoHost, type BunnyStreamConfig } from "./index.js";

const BASE = "https://video.bunnycdn.com";
const NOW = new Date("2026-10-01T12:00:00.000Z");
const NOW_SECONDS = NOW.getTime() / 1000;

const CONFIG: BunnyStreamConfig = {
  libraryId: "1234",
  apiKey: "api-key",
  cdnHostname: "vz-abc123.b-cdn.net",
  tokenKey: "token-key",
  webhookKey: "read-only-key",
};

interface Recorded {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

interface FakeVideo {
  guid: string;
  title: string;
  collectionId: string;
  status: number;
  length: number;
  storageSize: number;
  encodeProgress: number;
  transcodingMessages: { level: number; issueCode: number; message: string; value: string }[];
  watchTimeChart: Record<string, number>;
}

interface FakeCollection {
  guid: string;
  name: string;
  totalSize: number;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function page<T>(all: T[], url: URL, pageSize: number): Response {
  const current = Number(url.searchParams.get("page") ?? 1);
  return json({
    totalItems: all.length,
    currentPage: current,
    itemsPerPage: pageSize,
    items: all.slice((current - 1) * pageSize, current * pageSize),
  });
}

function fakeBunny(options: { pageSize?: number } = {}) {
  const collections: FakeCollection[] = [];
  const videos = new Map<string, FakeVideo>();
  const requests: Recorded[] = [];
  const throttled = new Map<string, number>();
  const inFlight = { now: 0, max: 0 };
  let created = 0;

  function addCollection(name: string, totalSize = 0): FakeCollection {
    const collection = { guid: `col-${collections.length + 1}`, name, totalSize };
    collections.push(collection);
    return collection;
  }

  function addVideo(fields: Partial<FakeVideo> = {}): FakeVideo {
    created += 1;
    const video: FakeVideo = {
      guid: `g${created}`,
      title: "org_1/asset_1",
      collectionId: "col-1",
      status: 0,
      length: 0,
      storageSize: 0,
      encodeProgress: 0,
      transcodingMessages: [],
      watchTimeChart: {},
      ...fields,
    };
    videos.set(video.guid, video);
    return video;
  }

  function videoModel(video: FakeVideo) {
    const { watchTimeChart: _, ...model } = video;
    return { videoLibraryId: 1234, ...model };
  }

  function route(method: string, url: URL, body: unknown): Response {
    const path = url.pathname.replace(/^\/library\/1234/, "");
    const pageSize = options.pageSize ?? 1000;
    if (path === "/collections" && method === "GET") {
      const search = (url.searchParams.get("search") ?? "").toLowerCase();
      return page(
        collections
          .filter((c) => c.name.toLowerCase().includes(search))
          .map((c) => ({ videoLibraryId: 1234, ...c })),
        url,
        pageSize,
      );
    }
    if (path === "/collections" && method === "POST") {
      const collection = addCollection((body as { name: string }).name);
      return json({ videoLibraryId: 1234, ...collection });
    }
    if (path === "/videos" && method === "GET") {
      const collectionId = url.searchParams.get("collection");
      return page(
        [...videos.values()].filter((v) => v.collectionId === collectionId).map(videoModel),
        url,
        pageSize,
      );
    }
    if (path === "/videos" && method === "POST") {
      const input = body as { title: string; collectionId: string };
      return json(videoModel(addVideo(input)));
    }
    if (path === "/statistics") {
      const video = videos.get(url.searchParams.get("videoGuid")!);
      return video
        ? json({ viewsChart: {}, watchTimeChart: video.watchTimeChart })
        : new Response(null, { status: 404 });
    }
    const guid = /^\/videos\/([^/]+)$/.exec(path)?.[1];
    const video = guid === undefined ? undefined : videos.get(guid);
    if (guid !== undefined && !video) {
      return new Response(null, { status: 404 });
    }
    if (video && method === "GET") {
      return json(videoModel(video));
    }
    if (video && method === "DELETE") {
      videos.delete(video.guid);
      return json({ success: true, message: "OK", statusCode: 200 });
    }
    throw new Error(`unexpected request ${method} ${url.href}`);
  }

  const fetchFake = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
    requests.push({
      method,
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body,
    });
    const guid = url.searchParams.get("videoGuid") ?? url.pathname;
    const remaining = throttled.get(guid) ?? 0;
    if (remaining > 0) {
      throttled.set(guid, remaining - 1);
      return new Response(null, { status: 429 });
    }
    inFlight.now += 1;
    inFlight.max = Math.max(inFlight.max, inFlight.now);
    await new Promise((resolve) => setTimeout(resolve, 1));
    inFlight.now -= 1;
    return route(method, url, body);
  });

  return {
    fetch: fetchFake as unknown as typeof fetch,
    requests,
    collections,
    videos,
    throttled,
    inFlight,
    addCollection,
    addVideo,
  };
}

function setup(config: Partial<BunnyStreamConfig> = {}, options: { pageSize?: number } = {}) {
  const bunny = fakeBunny(options);
  const sleep = vi.fn(async () => {});
  const host = new BunnyStreamVideoHost(
    { ...CONFIG, ...config },
    { fetch: bunny.fetch, now: () => NOW, sleep },
  );
  return { bunny, host, sleep };
}

function harness(): VideoHostContractHarness {
  const { bunny, host } = setup();
  return {
    host,
    provider: {
      receiveUpload(key) {
        Object.assign(bunny.videos.get(key)!, { status: 1 });
      },
      finishProcessing(key, durationSeconds) {
        Object.assign(bunny.videos.get(key)!, {
          status: 4,
          length: durationSeconds ?? 0,
          encodeProgress: 100,
          storageSize: 1503238553,
        });
      },
      failProcessing(key, reason) {
        Object.assign(bunny.videos.get(key)!, {
          status: 5,
          transcodingMessages: [{ level: 3, issueCode: 7, message: reason, value: "" }],
        });
      },
      holds: (key) => bunny.videos.has(key),
      calls: () => bunny.requests.length,
    },
    expects: { delivery: "hls", processes: true, downloadable: false, replacesKey: false },
  };
}

describe("VideoHost contract", () => {
  for (const c of videoHostContract(harness)) {
    it(c.name, c.run);
  }
});

const hosted = (key: string) => ({ orgId: "org_1", assetId: "asset_1", key });

function lines(requests: Recorded[]): string[] {
  return requests.map((r) => `${r.method} ${r.url.origin}${r.url.pathname}`);
}

describe("BunnyStreamVideoHost", () => {
  it("has the id bunny", () => {
    expect(setup().host.id).toBe("bunny");
  });

  it("createUpload uses the collection named exactly for the org", async () => {
    const { bunny, host } = setup();
    bunny.addCollection("org_10");
    const exact = bunny.addCollection("org_1");

    await host.createUpload(CONTRACT_UPLOAD);

    expect(bunny.requests[0]!.url.searchParams.get("search")).toBe("org_1");
    expect(bunny.collections).toHaveLength(2);
    expect(bunny.requests.at(-1)!.body).toMatchObject({ collectionId: exact.guid });
  });

  it("createUpload finds the exact collection on a later page", async () => {
    const { bunny, host } = setup({}, { pageSize: 1 });
    bunny.addCollection("org_10");
    const exact = bunny.addCollection("org_1");

    await host.createUpload(CONTRACT_UPLOAD);

    expect(bunny.collections).toHaveLength(2);
    expect(bunny.requests.at(-1)!.body).toMatchObject({ collectionId: exact.guid });
  });

  it("createUpload creates the collection when none has the exact name", async () => {
    const { bunny, host } = setup();
    bunny.addCollection("org_10");

    await host.createUpload(CONTRACT_UPLOAD);

    expect(lines(bunny.requests)).toEqual([
      `GET ${BASE}/library/1234/collections`,
      `POST ${BASE}/library/1234/collections`,
      `POST ${BASE}/library/1234/videos`,
    ]);
    expect(bunny.requests[1]!.body).toEqual({ name: "org_1" });
  });

  it("createUpload creates the collection when the search ends before its count", async () => {
    for (const items of [[], null]) {
      const { bunny } = setup();
      const host = new BunnyStreamVideoHost(CONFIG, {
        fetch: (async (input: string | URL | Request, init?: RequestInit) =>
          new URL(String(input)).searchParams.has("search")
            ? json({ totalItems: 1, items })
            : bunny.fetch(input, init)) as typeof fetch,
      });

      await host.createUpload(CONTRACT_UPLOAD);

      expect(bunny.collections).toHaveLength(1);
    }
  });

  it("createUpload creates nothing when the collection search answers no items", async () => {
    const { bunny } = setup();
    const host = new BunnyStreamVideoHost(CONFIG, {
      fetch: (async (input: string | URL | Request, init?: RequestInit) =>
        new URL(String(input)).searchParams.has("search")
          ? json({ totalItems: 1 })
          : bunny.fetch(input, init)) as typeof fetch,
    });

    await expect(host.createUpload(CONTRACT_UPLOAD)).rejects.toThrow(
      "Bunny Stream answered a list that cannot be read: create upload",
    );
    expect(bunny.collections).toEqual([]);
    expect(bunny.requests).toEqual([]);
  });

  it("createUpload creates the video and returns a tus creation ticket", async () => {
    const { bunny, host } = setup();
    const collection = bunny.addCollection("org_1");

    const plan = await host.createUpload(CONTRACT_UPLOAD);

    const video = bunny.requests.at(-1)!;
    expect(lines([video])).toEqual([`POST ${BASE}/library/1234/videos`]);
    expect(video.headers).toMatchObject({
      AccessKey: "api-key",
      "Content-Type": "application/json",
    });
    expect(video.body).toEqual({ title: "org_1/asset_1", collectionId: collection.guid });
    const expire = NOW_SECONDS + 86400;
    expect(plan).toEqual({
      key: "g1",
      upload: {
        protocol: "tus",
        url: `${BASE}/tusupload`,
        create: true,
        headers: {
          AuthorizationSignature: createHash("sha256")
            .update(`1234api-key${expire}g1`)
            .digest("hex"),
          AuthorizationExpire: String(expire),
          VideoId: "g1",
          LibraryId: "1234",
        },
        metadata: { filetype: "video/mp4", title: "org_1/asset_1", collection: collection.guid },
        chunkSize: null,
        expiresInSeconds: 86400,
      },
    });
  });

  it("takes the upload lifetime and the API address from the config", async () => {
    const { bunny, host } = setup({
      uploadExpirySeconds: 7200,
      apiBaseUrl: "https://bunny.test/",
    });
    bunny.addCollection("org_1");

    const { upload } = await host.createUpload(CONTRACT_UPLOAD);

    expect(upload).toMatchObject({
      url: "https://bunny.test/tusupload",
      expiresInSeconds: 7200,
      headers: { AuthorizationExpire: String(NOW_SECONDS + 7200) },
    });
    expect(bunny.requests[0]!.url.origin).toBe("https://bunny.test");
  });

  it("maps each Bunny status", async () => {
    const { bunny, host } = setup();
    const video = bunny.addVideo();
    const answer = (fields: Partial<FakeVideo>) => {
      Object.assign(video, fields);
      return host.status(hosted(video.guid));
    };

    expect(await answer({ status: 0 })).toEqual({ state: "awaiting-upload" });
    for (const status of [1, 2, 3, 7, 8]) {
      expect(await answer({ status, encodeProgress: 40 })).toEqual({
        state: "processing",
        percent: 40,
      });
    }
    expect(await answer({ status: 4, length: 780, storageSize: 1503238553 })).toEqual({
      state: "ready",
      durationSeconds: 780,
      size: 1503238553,
    });
    expect(await answer({ status: 5 })).toMatchObject({ state: "failed", stage: "processing" });
    expect(await answer({ status: 6 })).toMatchObject({ state: "failed", stage: "upload" });
    expect(await host.status(hosted("gone"))).toEqual({
      state: "failed",
      stage: "missing",
      reason: expect.any(String),
    });
    expect(await host.uploaded(hosted("gone"))).toMatchObject({ stage: "missing" });
    expect(lines(bunny.requests.slice(0, 1))).toEqual([`GET ${BASE}/library/1234/videos/g1`]);
    expect(bunny.requests[0]!.headers).toMatchObject({ AccessKey: "api-key" });
  });

  it("does not know a length or a size of 0", async () => {
    const { bunny, host } = setup();
    const video = bunny.addVideo({ status: 4, length: 0, storageSize: 0 });

    expect(await host.status(hosted(video.guid))).toEqual({
      state: "ready",
      durationSeconds: null,
    });

    Object.assign(video, { length: 780 });
    expect(await host.status(hosted(video.guid))).toEqual({
      state: "ready",
      durationSeconds: 780,
    });

    Object.assign(video, { length: 0, storageSize: 1503238553 });
    expect(await host.status(hosted(video.guid))).toEqual({
      state: "ready",
      durationSeconds: null,
      size: 1503238553,
    });
  });

  it("createUpload refuses a created collection or video without a guid", async () => {
    for (const [path, what] of [
      ["/library/1234/collections", "collection"],
      ["/library/1234/videos", "video"],
    ]) {
      for (const answered of [{}, { guid: "" }, { guid: null }]) {
        const { bunny } = setup();
        const host = new BunnyStreamVideoHost(CONFIG, {
          fetch: (async (input: string | URL | Request, init?: RequestInit) =>
            init?.method === "POST" && new URL(String(input)).pathname === path
              ? json(answered)
              : bunny.fetch(input, init)) as typeof fetch,
        });

        await expect(host.createUpload(CONTRACT_UPLOAD)).rejects.toThrow(
          `Bunny Stream created a ${what} without a guid`,
        );
        expect(bunny.videos.size).toBe(0);
      }
    }
  });

  it("throws on an answer it cannot use", async () => {
    const { bunny, host } = setup();
    const video = bunny.addVideo({ status: 99 });
    await expect(host.status(hosted(video.guid))).rejects.toThrow("99");

    const refusing = new BunnyStreamVideoHost(CONFIG, {
      fetch: (async () => new Response(null, { status: 401 })) as typeof fetch,
    });
    await expect(refusing.status(hosted("g1"))).rejects.toThrow("401");
    await expect(refusing.remove("g1")).rejects.toThrow("401");
  });

  it("the reason is the transcoding message, else a fixed sentence", async () => {
    const { bunny, host } = setup();
    const video = bunny.addVideo({
      status: 5,
      transcodingMessages: [
        { level: 3, issueCode: 7, message: "The file is corrupted", value: "" },
        { level: 3, issueCode: 4, message: "Invalid framerate", value: "" },
      ],
    });

    expect(await host.status(hosted(video.guid))).toEqual({
      state: "failed",
      stage: "processing",
      reason: "The file is corrupted; Invalid framerate",
    });

    video.transcodingMessages = [];
    expect(await host.status(hosted(video.guid))).toEqual({
      state: "failed",
      stage: "processing",
      reason: "Bunny could not encode the video",
    });

    video.status = 6;
    expect(await host.status(hosted(video.guid))).toEqual({
      state: "failed",
      stage: "upload",
      reason: "The upload failed",
    });
  });

  it("prefers the error messages to warnings and information", async () => {
    const { bunny, host } = setup();
    const message = (level: number, text: string) => ({
      level,
      issueCode: 2,
      message: text,
      value: "",
    });
    const video = bunny.addVideo({
      status: 5,
      transcodingMessages: [
        message(1, "Encoding started"),
        message(3, "The file is corrupted"),
        message(2, "Transcoded with warnings"),
      ],
    });

    expect(await host.status(hosted(video.guid))).toMatchObject({
      reason: "The file is corrupted",
    });

    video.transcodingMessages = [message(1, "Encoding started"), message(2, "Odd framerate")];
    expect(await host.status(hosted(video.guid))).toMatchObject({
      reason: "Encoding started; Odd framerate",
    });
  });

  it("caps each wait on 429 while a register request is open", async () => {
    const sleep = vi.fn(async () => {});
    let retryAfter: string | null = "3600";
    let calls = 0;
    const host = new BunnyStreamVideoHost(CONFIG, {
      sleep,
      fetch: (async () => {
        calls += 1;
        return new Response(null, {
          status: 429,
          headers: retryAfter ? { "Retry-After": retryAfter } : {},
        });
      }) as typeof fetch,
    });

    await expect(host.createUpload(CONTRACT_UPLOAD)).rejects.toThrow("429");
    expect(sleep.mock.calls).toEqual([[5000], [5000], [5000], [5000], [5000]]);
    expect(calls).toBe(6);

    sleep.mockClear();
    retryAfter = null;
    await expect(host.createUpload(CONTRACT_UPLOAD)).rejects.toThrow("429");
    expect(sleep.mock.calls).toEqual([[1000], [2000], [4000], [5000], [5000]]);
  });

  it("playback signs a path token over the video's directory", async () => {
    const { bunny, host } = setup();
    const expires = NOW_SECONDS + 21600;
    const token = `HS256-${createHmac("sha256", "token-key")
      .update(`/g1/${expires}token_path=/g1/`)
      .digest("base64url")}`;

    expect(await host.playback("g1", { expiresInSeconds: 21600, filename: "a.mp4" })).toEqual({
      url: `https://vz-abc123.b-cdn.net/bcdn_token=${token}&expires=${expires}&token_path=%2Fg1%2F/g1/playlist.m3u8`,
      delivery: "hls",
    });
    expect(token).not.toContain("=");
    expect(bunny.requests).toEqual([]);
  });

  it("has no download", () => {
    expect("download" in setup().host).toBe(false);
  });

  it("remove deletes the video", async () => {
    const { bunny, host } = setup();
    const video = bunny.addVideo();

    await host.remove(video.guid);

    expect(lines(bunny.requests)).toEqual([`DELETE ${BASE}/library/1234/videos/g1`]);
    expect(bunny.videos.size).toBe(0);
  });
});

describe("BunnyStreamVideoHost config", () => {
  const refusal = (config: Partial<BunnyStreamConfig>) => {
    try {
      setup(config);
    } catch (error) {
      return String(error);
    }
    return undefined;
  };

  it.each([
    "",
    "secret\n_key",
    "secret_key\n",
    "secret key",
    "secret\u0000key",
    "secret\u007fkey",
    "secret\u00a0key",
  ])("refuses an API key that no header can carry, without quoting it: %j", (apiKey) => {
    const message = refusal({ apiKey });
    expect(message).toMatch(/Bunny Stream apiKey must/);
    expect(message).not.toContain("secret");
  });

  it.each([
    "",
    "https://vz-abc123.b-cdn.net",
    "vz-abc123.b-cdn.net/",
    "vz-abc123.b-cdn.net/path",
    " vz-abc123.b-cdn.net",
    "vz-abc123.b-cdn.net\n",
    "user@vz-abc123.b-cdn.net",
    "vz-abc123.b-cdn.net?x=1",
  ])("refuses a cdnHostname that is not a bare host name: %j", (cdnHostname) => {
    expect(refusal({ cdnHostname })).toMatch(/Bunny Stream cdnHostname must be a bare host name/);
  });

  it("refuses an empty tokenKey", () => {
    expect(refusal({ tokenKey: "" })).toMatch(/Bunny Stream tokenKey must/);
  });

  it.each(["ftp://cdn.test", "https://cdn.test/path?x=1", "cdn.test"])(
    "refuses a cdnBaseUrl that is not an http or https address with no query: %j",
    (cdnBaseUrl) => {
      expect(refusal({ cdnBaseUrl })).toMatch(/Bunny Stream cdnBaseUrl must/);
    },
  );

  it("signs playback links on the cdnBaseUrl when one is given", async () => {
    const { host } = setup({ cdnBaseUrl: "http://127.0.0.1:8017/bunny-cdn/" });
    const { url } = await host.playback("g1", { expiresInSeconds: 60 });
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:8017\/bunny-cdn\/bcdn_token=.+\/g1\/playlist\.m3u8$/);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "refuses an uploadExpirySeconds that is not a positive integer: %d",
    (uploadExpirySeconds) => {
      expect(refusal({ uploadExpirySeconds })).toMatch(/Bunny Stream uploadExpirySeconds must/);
    },
  );
});

describe("BunnyStreamVideoHost check", () => {
  const CDN = "https://vz-abc123.b-cdn.net/";
  const UNSIGNED = /^https:\/\/vz-abc123\.b-cdn\.net\/[0-9a-f-]{36}\/playlist\.m3u8$/;
  const SIGNED = /^https:\/\/vz-abc123\.b-cdn\.net\/bcdn_token=/;

  function checking(answers: {
    api?: (Response | Error)[];
    unsigned?: (Response | Error)[];
    signed?: (Response | Error)[];
  }) {
    const asked: string[] = [];
    const next = (list: (Response | Error)[] | undefined, fallback: number) => {
      const answer = list?.shift();
      if (answer instanceof Error) {
        throw answer;
      }
      return answer ?? new Response(null, { status: fallback });
    };
    const fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      asked.push(url);
      if (!url.startsWith(CDN)) {
        return next(answers.api, 200);
      }
      return SIGNED.test(url) ? next(answers.signed, 404) : next(answers.unsigned, 403);
    });
    const sleep = vi.fn(async () => {});
    const host = new BunnyStreamVideoHost(CONFIG, { fetch, now: () => NOW, sleep });
    return { host, asked, sleep };
  }

  it("passes when the API key works, a link with no token is refused and a signed one is not", async () => {
    const { host, asked } = checking({});

    await expect(host.check()).resolves.toEqual({ unchecked: [] });

    expect(asked).toHaveLength(3);
    expect(asked[0]).toBe(`${BASE}/library/1234/videos?page=1&itemsPerPage=1`);
    expect(asked[1]).toMatch(UNSIGNED);
    expect(asked[2]).toMatch(SIGNED);
  });

  it.each([401, 403, 404])("fails when the library list answers %d", async (status) => {
    const { host } = checking({ api: [json({ Message: "Unauthorized" }, status)] });

    await expect(host.check()).rejects.toThrow(
      `Bunny Stream answered ${status} to a list of the library's videos, so the library id or the API key is wrong: Unauthorized`,
    );
  });

  it.each([200, 404])("fails when the pull zone answers %d to a link with no token", async (status) => {
    const { host } = checking({ unsigned: [new Response(null, { status })] });

    await expect(host.check()).rejects.toThrow(
      `Bunny Stream's pull zone vz-abc123.b-cdn.net answered ${status} to a link with no token, so anyone with a video's link can play it. Turn on token authentication for the library's pull zone.`,
    );
  });

  it("says that the token key may be wrong when a signed link is refused, and still passes", async () => {
    const { host } = checking({ signed: [new Response(null, { status: 403 })] });

    await expect(host.check()).resolves.toEqual({
      unchecked: [
        "Bunny Stream's pull zone vz-abc123.b-cdn.net refused a signed link to a file that does not exist with 403, which can mean that BUNNY_STREAM_TOKEN_KEY is not the pull zone's token authentication key",
      ],
    });
  });

  it("asks again after a server error or a lost answer", async () => {
    const { host, asked, sleep } = checking({
      api: [new TypeError("fetch failed")],
      unsigned: [new Response(null, { status: 503 }), new TypeError("fetch failed")],
    });

    await expect(host.check()).resolves.toEqual({ unchecked: [] });

    expect(asked).toHaveLength(6);
    expect(sleep).toHaveBeenCalledTimes(3);
  });

  it("passes with what it could not check when Bunny does not answer", async () => {
    const lost = () => [1, 2, 3].map(() => new TypeError("fetch failed"));
    const { host } = checking({ api: lost(), unsigned: lost() });

    await expect(host.check()).resolves.toEqual({
      unchecked: [
        "Bunny Stream could not be asked whether the library id and API key work: fetch failed",
        "Bunny Stream's pull zone vz-abc123.b-cdn.net could not be asked whether it requires token authentication",
      ],
    });
  });

  it("passes with what it could not check when the pull zone keeps answering with a server error", async () => {
    const failing = () => [1, 2, 3].map(() => new Response(null, { status: 502 }));
    const { host } = checking({ signed: failing() });

    await expect(host.check()).resolves.toEqual({
      unchecked: [
        "Bunny Stream's pull zone vz-abc123.b-cdn.net could not be asked whether the token key signs links it accepts: it answered 502",
      ],
    });
  });
});

describe("BunnyStreamVideoHost request timeout", () => {
  function aborted(signal: AbortSignal): Promise<never> {
    return new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    });
  }

  const silent = (async (_: string | URL | Request, init?: RequestInit) =>
    aborted(init!.signal!)) as typeof fetch;

  const stalled = (async (_: string | URL | Request, init?: RequestInit) =>
    new Response(
      new ReadableStream({
        start: (controller) =>
          aborted(init!.signal!).catch((reason: unknown) => controller.error(reason)),
      }),
    )) as typeof fetch;

  const operations: [string, (host: BunnyStreamVideoHost) => Promise<unknown>][] = [
    ["create upload", (host) => host.createUpload(CONTRACT_UPLOAD)],
    ["read video", (host) => host.status(hosted("g1"))],
    ["remove video", (host) => host.remove("g1")],
    [
      "read usage",
      (host) => host.usage({ orgIds: ["org_1"], from: new Date(0), to: new Date(86400000) }),
    ],
  ];

  for (const [operation, call] of operations) {
    it(`gives up on a request that never answers: ${operation}`, async () => {
      const host = new BunnyStreamVideoHost(CONFIG, {
        fetch: silent,
        requestTimeoutMs: 20,
        sleep: async () => {},
      });
      await expect(call(host)).rejects.toThrow(
        new Error(`Bunny Stream did not answer in 0.02 s: ${operation}`),
      );
    });
  }

  it("gives up on an answer whose body never ends", async () => {
    const host = new BunnyStreamVideoHost(CONFIG, { fetch: stalled, requestTimeoutMs: 20 });
    await expect(host.status(hosted("g1"))).rejects.toThrow("did not answer in 0.02 s");
  });

  it("allows each request ten seconds and names no secret when it runs out", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    const host = new BunnyStreamVideoHost(CONFIG, {
      fetch: (async (_: string | URL | Request, init?: RequestInit) => {
        throw init!.signal!.reason;
      }) as typeof fetch,
    });

    const error = (await host.createUpload(CONTRACT_UPLOAD).catch((e: unknown) => e)) as Error;

    expect(timeout).toHaveBeenCalledWith(10000);
    timeout.mockRestore();
    expect(error.message).toBe("Bunny Stream did not answer in 10 s: create upload");
    expect(error.cause).toBeUndefined();
    for (const secret of [CONFIG.apiKey, CONFIG.tokenKey, CONFIG.webhookKey!]) {
      expect(error.message).not.toContain(secret);
    }
  });
});

describe("BunnyStreamVideoHost second try of remove", () => {
  type Answer = (signal: AbortSignal) => Promise<Response>;

  function removing(answers: Answer[]) {
    const sent: string[] = [];
    const sleep = vi.fn(async () => {});
    const host = new BunnyStreamVideoHost(CONFIG, {
      sleep,
      requestTimeoutMs: 20,
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        sent.push(`${init?.method} ${new URL(String(input)).pathname}`);
        return answers[sent.length - 1]!(init!.signal!);
      }) as typeof fetch,
    });
    return { host, sent, sleep };
  }

  const answer =
    (status: number, headers: Record<string, string> = {}): Answer =>
    async () =>
      new Response(null, { status, headers });
  const DELETE = "DELETE /library/1234/videos/g1";

  it.each<[string, Answer, number]>([
    ["a 5xx", answer(503), 1000],
    ["a 429", answer(429), 1000],
    ["a 429 with a Retry-After", answer(429, { "Retry-After": "3" }), 3000],
    ["a 429 that asks for a long wait", answer(429, { "Retry-After": "3600" }), 5000],
    ["a lost connection", () => Promise.reject(new TypeError("fetch failed")), 1000],
    [
      "a request that is never answered",
      (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
      1000,
    ],
  ])("follows %s", async (_, failure, wait) => {
    for (const status of [200, 404]) {
      const { host, sent, sleep } = removing([failure, answer(status)]);
      await host.remove("g1");
      expect(sent).toEqual([DELETE, DELETE]);
      expect(sleep.mock.calls).toEqual([[wait]]);
    }
  });

  it("is the last one, and does not follow a refusal", async () => {
    const twice = removing([answer(500), answer(502)]);
    await expect(twice.host.remove("g1")).rejects.toThrow("answered 502: remove video");
    expect(twice.sent).toHaveLength(2);

    const refused = removing([answer(403)]);
    await expect(refused.host.remove("g1")).rejects.toThrow("answered 403: remove video");
    expect(refused.sent).toHaveLength(1);
    expect(refused.sleep).not.toHaveBeenCalled();
  });
});

describe("BunnyStreamVideoHost failures", () => {
  const answering = (answer: () => Promise<Response>) =>
    new BunnyStreamVideoHost(CONFIG, { fetch: answer as typeof fetch, sleep: async () => {} });
  const errorOf = (call: Promise<unknown>) =>
    call.then(
      () => undefined,
      (thrown: Error) => thrown,
    );
  const usageOf = (host: BunnyStreamVideoHost) =>
    host.usage({ orgIds: ["org_1"], from: new Date(0), to: new Date(86400000) });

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
      const host = answering(() => Promise.reject(cause));
      const reading = await errorOf(host.status(hosted("g1")));
      expect(reading?.message).toBe(`Bunny Stream could not be reached for read video: ${reason}`);
      expect(reading?.cause).toBe(cause);
      const creating = await errorOf(host.createUpload(CONTRACT_UPLOAD));
      expect(creating?.message).toBe(
        `Bunny Stream could not be reached for create upload: ${reason}`,
      );
      const counting = await errorOf(usageOf(host));
      expect(counting?.message).toBe(`Bunny Stream could not be reached for read usage: ${reason}`);
    }
  });

  it("names the operation of an answer that is cut off", async () => {
    const cut = new TypeError("terminated", { cause: new Error("other side closed") });
    const host = answering(async () =>
      Object.assign(new Response("{}"), { text: () => Promise.reject(cut) }),
    );
    await expect(host.status(hosted("g1"))).rejects.toThrow(
      "Bunny Stream could not be reached for read video: other side closed",
    );
  });

  it("names the operation of a 200 it cannot read, without its text", async () => {
    for (const body of ["<html>bad gateway</html>", "", "null"]) {
      const host = answering(async () => new Response(body));
      const message = (operation: string) =>
        `Bunny Stream answered 200 with a body that cannot be read: ${operation}`;
      expect((await errorOf(host.status(hosted("g1"))))?.message).toBe(message("read video"));
      expect((await errorOf(host.createUpload(CONTRACT_UPLOAD)))?.message).toBe(
        message("create upload"),
      );
      expect((await errorOf(usageOf(host)))?.message).toBe(message("read usage"));
    }
  });

  it("names the operation of a refusal and gives Bunny's own message", async () => {
    for (const [body, reason] of [
      [
        '{"success":false,"message":"The video is locked","statusCode":400}',
        ": The video is locked",
      ],
      ['{"ErrorKey":"video","Field":"","Message":"The video is locked"}', ": The video is locked"],
      ["The video is locked\n", ": The video is locked"],
      ["x".repeat(500), `: ${"x".repeat(200)}`],
      ["{}", ""],
      ["", ""],
    ] as const) {
      for (const status of [400, 401, 503]) {
        const host = answering(async () => new Response(body, { status }));
        for (const [call, operation] of [
          [host.status(hosted("g1")), "read video"],
          [host.createUpload(CONTRACT_UPLOAD), "create upload"],
          [host.remove("g1"), "remove video"],
          [usageOf(host), "read usage"],
        ] as const) {
          expect((await errorOf(call))?.message).toBe(
            `Bunny Stream answered ${status}: ${operation}${reason}`,
          );
        }
      }
    }
  });

  it("names a refusal whose body is cut off", async () => {
    const host = answering(async () =>
      Object.assign(new Response(null, { status: 403 }), {
        text: () => Promise.reject(new TypeError("terminated")),
      }),
    );
    await expect(host.status(hosted("g1"))).rejects.toThrow(
      new Error("Bunny Stream answered 403: read video"),
    );
    await expect(usageOf(host)).rejects.toThrow(new Error("Bunny Stream answered 403: read usage"));
  });
});

describe("BunnyStreamVideoHost notification", () => {
  function signed(body: string, key = "read-only-key") {
    return {
      headers: {
        "x-bunnystream-signature-version": "v1",
        "x-bunnystream-signature-algorithm": "hmac-sha256",
        "x-bunnystream-signature": createHmac("sha256", key).update(body).digest("hex"),
      } as Record<string, string | undefined>,
      rawBody: Buffer.from(body),
    };
  }

  const event = (fields: Record<string, unknown> = {}) =>
    JSON.stringify({ VideoLibraryId: 1234, VideoGuid: "g1", Status: 3, ...fields });

  async function reasonOf(request: ReturnType<typeof signed>) {
    const error: unknown = await setup().host.notification!(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InvalidVideoNotificationError);
    return (error as InvalidVideoNotificationError).reason;
  }

  it("names the key of a signed webhook and calls nothing", async () => {
    const { bunny, host } = setup();
    expect(await host.notification!(signed(event()))).toEqual({ key: "g1" });
    expect(bunny.requests).toEqual([]);
  });

  it("reads the headers in any letter case", async () => {
    const { headers, rawBody } = signed(event());
    const request = {
      rawBody,
      headers: {
        "X-BunnyStream-Signature-Version": headers["x-bunnystream-signature-version"],
        "X-BunnyStream-Signature-Algorithm": headers["x-bunnystream-signature-algorithm"],
        "X-BunnyStream-Signature": headers["x-bunnystream-signature"],
      },
    };
    expect(await setup().host.notification!(request)).toEqual({ key: "g1" });
  });

  it("does not judge the age of an event", async () => {
    const request = signed(event({ Timestamp: "2020-01-01T00:00:00.0000000Z" }));
    expect(await setup().host.notification!(request)).toEqual({ key: "g1" });
  });

  it("returns null for another library", async () => {
    expect(await setup().host.notification!(signed(event({ VideoLibraryId: 999 })))).toBeNull();
  });

  it("rejects a bad signature", async () => {
    expect(await reasonOf(signed(event(), "another-key"))).toBe("signature");

    const altered = signed(event());
    altered.rawBody = Buffer.from(event({ VideoGuid: "g2" }));
    expect(await reasonOf(altered)).toBe("signature");

    for (const [name, value] of [
      ["x-bunnystream-signature", undefined],
      ["x-bunnystream-signature", "abc"],
      ["x-bunnystream-signature-version", "v2"],
      ["x-bunnystream-signature-algorithm", "md5"],
    ] as const) {
      const request = signed(event());
      request.headers[name] = value;
      expect(await reasonOf(request)).toBe("signature");
    }
  });

  it("rejects a body it cannot read", async () => {
    for (const body of ["not json", "null", "[]", "{}", event({ VideoGuid: 7 })]) {
      expect(await reasonOf(signed(body))).toBe("malformed");
    }
  });

  it("has no notification without a webhook key", () => {
    expect(setup({ webhookKey: undefined }).host.notification).toBeUndefined();
  });
});

describe("BunnyStreamVideoHost usage", () => {
  const period = {
    from: new Date("2026-09-30T00:00:00.000Z"),
    to: new Date("2026-10-01T00:00:00.000Z"),
  };

  function seeded(pageSize?: number) {
    const context = setup({}, { pageSize });
    const { bunny } = context;
    const first = bunny.addCollection("org_1", 1000);
    const similar = bunny.addCollection("org_10", 7);
    const second = bunny.addCollection("org_1", 500);
    for (let i = 0; i < 12; i += 1) {
      bunny.addVideo({
        collectionId: i < 8 ? first.guid : second.guid,
        watchTimeChart: { "2026-09-30T00:00:00Z": 10, "2026-10-01T00:00:00Z": 99 },
      });
    }
    bunny.addVideo({
      collectionId: similar.guid,
      watchTimeChart: { "2026-09-30T00:00:00Z": 500 },
    });
    return context;
  }

  const settled = () => new Promise((resolve) => setImmediate(resolve));

  const statisticsGuid = (url: URL) =>
    url.pathname.endsWith("/statistics")
      ? Number(url.searchParams.get("videoGuid")!.slice(1))
      : undefined;

  const statisticsOf = (requests: Recorded[]) =>
    requests.filter((r) => r.url.pathname === "/library/1234/statistics");

  it("usage sums watch time over the org's videos and size over its collections", async () => {
    const { bunny, host } = seeded();

    expect(await host.usage({ orgIds: ["org_1"], ...period })).toEqual({
      org_1: { deliveredSeconds: 120, storedSeconds: null, storedBytes: 1500 },
    });

    const statistics = statisticsOf(bunny.requests);
    expect(statistics.map((r) => r.url.searchParams.get("videoGuid")).sort()).toEqual(
      Array.from({ length: 12 }, (_, i) => `g${i + 1}`).sort(),
    );
    expect(statistics[0]!.url.searchParams.get("dateFrom")).toBe("2026-09-30T00:00:00.000Z");
    expect(statistics[0]!.url.searchParams.get("dateTo")).toBe("2026-10-01T00:00:00.000Z");
    expect(bunny.inFlight.max).toBe(5);
  });

  it("reads every page of collections and videos", async () => {
    const { host } = seeded(2);
    expect(await host.usage({ orgIds: ["org_1", "org_10", "org_2"], ...period })).toEqual({
      org_1: { deliveredSeconds: 120, storedSeconds: null, storedBytes: 1500 },
      org_10: { deliveredSeconds: 500, storedSeconds: null, storedBytes: 7 },
      org_2: { deliveredSeconds: 0, storedSeconds: null, storedBytes: 0 },
    });
  });

  it("gives the same figures in any order when it reads everything", async () => {
    const expected = {
      org_1: { deliveredSeconds: 120, storedSeconds: null, storedBytes: 1500 },
      org_10: { deliveredSeconds: 500, storedSeconds: null, storedBytes: 7 },
      org_2: { deliveredSeconds: 0, storedSeconds: null, storedBytes: 0 },
    };

    for (const orgIds of [
      ["org_1", "org_10", "org_2"],
      ["org_2", "org_10", "org_1"],
    ]) {
      const { bunny, host } = seeded();
      expect(await host.usage({ orgIds, ...period })).toEqual(expected);
      expect(statisticsOf(bunny.requests)).toHaveLength(13);
    }
  });

  it("reports unknown watch time when an org's videos sum to zero", async () => {
    const { bunny, host } = setup();
    const unwatched = bunny.addCollection("org_1", 100);
    const watched = bunny.addCollection("org_2", 200);
    bunny.addCollection("org_3");
    bunny.addVideo({
      collectionId: unwatched.guid,
      watchTimeChart: { "2026-09-30T00:00:00Z": 0 },
    });
    bunny.addVideo({ collectionId: unwatched.guid });
    bunny.addVideo({ collectionId: watched.guid });
    bunny.addVideo({
      collectionId: watched.guid,
      watchTimeChart: { "2026-09-30T00:00:00Z": 42 },
    });

    expect(await host.usage({ orgIds: ["org_1", "org_2", "org_3", "org_4"], ...period })).toEqual({
      org_1: { deliveredSeconds: null, storedSeconds: null, storedBytes: 100 },
      org_2: { deliveredSeconds: 42, storedSeconds: null, storedBytes: 200 },
      org_3: { deliveredSeconds: 0, storedSeconds: null, storedBytes: 0 },
      org_4: { deliveredSeconds: 0, storedSeconds: null, storedBytes: 0 },
    });
  });

  type Answer = { totalItems: number; items?: unknown };
  const listOf = (totalItems: number, ...ids: string[]): Answer => ({
    totalItems,
    items: ids.map((guid) => ({ guid })),
  });

  function scripted(videoPages: Answer[], options: { collections?: Answer[]; gone?: string } = {}) {
    const secondsOf: Record<string, number> = { v0: 1, v1: 2, v2: 4, v3: 8 };
    const c1 = { guid: "c1", name: "org_1", totalSize: 100 };
    const collections = options.collections ?? [{ totalItems: 1, items: [c1] }];
    const videos = [...videoPages];
    const asked: string[] = [];
    const statistics: string[] = [];
    const host = new BunnyStreamVideoHost(CONFIG, {
      sleep: async () => {},
      fetch: (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        const guid = url.searchParams.get("videoGuid");
        if (guid !== null) {
          statistics.push(guid);
          return guid === options.gone
            ? new Response(null, { status: 404 })
            : json({ watchTimeChart: { "2026-09-30T00:00:00Z": secondsOf[guid] } });
        }
        asked.push(url.searchParams.get("page")!);
        for (let turns = 0; turns < 5; turns += 1) {
          await settled();
        }
        return json((url.pathname.endsWith("/collections") ? collections : videos).shift());
      }) as typeof fetch,
    });
    const usage = (orgIds = ["org_1"]) => host.usage({ orgIds, ...period });
    return { usage, asked, statistics };
  }

  const twice = (...pages: Answer[]) => [...pages, ...pages];
  const incomplete: Record<string, Answer[]> = {
    "a repeated video": [listOf(4, "v0", "v1"), listOf(4, "v1", "v2")],
    "the same page twice": [listOf(4, "v0", "v1"), listOf(4, "v0", "v1")],
    "a video twice on one page": [listOf(4, "v0", "v1"), listOf(4, "v2", "v2")],
    "a count that drops to zero": [listOf(4, "v0", "v1"), listOf(0)],
    "a count that drops to zero and null items": [
      listOf(4, "v0", "v1"),
      { totalItems: 0, items: null },
    ],
    "a count that drops": [listOf(4, "v0", "v1"), listOf(3, "v3")],
    "a count that grows": [listOf(4, "v0", "v1"), listOf(5, "v2", "v3")],
    "an empty page before the count": [listOf(4, "v0", "v1"), listOf(4)],
    "missing items before the count": [listOf(4, "v0", "v1"), { totalItems: 4 }],
    "more videos than the count": [listOf(3, "v0", "v1"), listOf(3, "v2", "v3")],
  };

  for (const [name, pages] of Object.entries(incomplete)) {
    it(`reads a list again from the start after ${name}`, async () => {
      const whole = [listOf(4, "v0", "v1"), listOf(4, "v2", "v3")];
      const { usage, asked, statistics } = scripted([...pages, ...whole]);

      expect(await usage()).toEqual({
        org_1: { deliveredSeconds: 15, storedSeconds: null, storedBytes: 100 },
      });
      expect(asked).toEqual(["1", "1", "2", "1", "2"]);
      expect(statistics.sort()).toEqual(["v0", "v1", "v2", "v3"]);
    });

    it(`gives both figures of an org up after ${name} in both passes`, async () => {
      const { usage, asked } = scripted(twice(...pages));

      expect(await usage()).toEqual({
        org_1: { deliveredSeconds: null, storedSeconds: null, storedBytes: null },
      });
      expect(asked).toEqual(["1", "1", "2", "1", "2"]);
    });
  }

  for (const gone of [undefined, "v0"]) {
    it(`leaves out a video deleted while its list was read, its statistics ${gone ? "gone" : "read"}`, async () => {
      const { usage, statistics } = scripted(
        [listOf(3, "v0", "v1"), listOf(2), listOf(2, "v1", "v2")],
        { gone },
      );

      expect(await usage()).toEqual({
        org_1: { deliveredSeconds: 6, storedSeconds: null, storedBytes: 100 },
      });
      expect(new Set(statistics)).toEqual(new Set(["v0", "v1", "v2"]));
    });
  }

  it("gives the delivered figure up when a video still listed in the second pass was not read", async () => {
    const { usage } = scripted(
      [listOf(4, "v0", "v1"), listOf(3, "v3"), listOf(3, "v0", "v1"), listOf(3, "v3")],
      { gone: "v0" },
    );

    expect(await usage()).toEqual({
      org_1: { deliveredSeconds: null, storedSeconds: null, storedBytes: 100 },
    });
  });

  const collectionPage = (...ids: string[]): Answer => ({
    totalItems: 2,
    items: ids.map((id) => ({ guid: `c${id}`, name: `org_${id}`, totalSize: 100 })),
  });

  it("fails when the list of collections repeats a collection in both passes", async () => {
    const { usage, asked } = scripted([], {
      collections: twice(collectionPage("1"), collectionPage("1")),
    });

    await expect(usage(["org_1", "org_2"])).rejects.toThrow(
      "Bunny Stream answered a list that is not complete: read usage",
    );
    expect(asked).toEqual(["1", "2", "1", "2"]);
  });

  it("reads the list of collections again when it repeats a collection once", async () => {
    const { usage } = scripted([listOf(1, "v0"), listOf(1, "v1")], {
      collections: [
        collectionPage("1"),
        collectionPage("1"),
        collectionPage("1"),
        collectionPage("2"),
      ],
    });

    expect(await usage(["org_1", "org_2"])).toEqual({
      org_1: { deliveredSeconds: 1, storedSeconds: null, storedBytes: 100 },
      org_2: { deliveredSeconds: 2, storedSeconds: null, storedBytes: 100 },
    });
  });

  it("reports an unknown stored figure for a collection without a size", async () => {
    const items = [
      { guid: "c1", name: "org_1", totalSize: 100 },
      { guid: "c2", name: "org_1" },
      { guid: "c3", name: "org_2", totalSize: "7" },
      { guid: "c4", totalSize: 5 },
    ];
    const { usage } = scripted([listOf(1, "v0"), listOf(1, "v1"), listOf(1, "v2")], {
      collections: [{ totalItems: 4, items }],
    });

    expect(await usage(["org_1", "org_2", "org_3"])).toEqual({
      org_1: { deliveredSeconds: 3, storedSeconds: null, storedBytes: null },
      org_2: { deliveredSeconds: 4, storedSeconds: null, storedBytes: null },
      org_3: { deliveredSeconds: 0, storedSeconds: null, storedBytes: 0 },
    });
  });

  it("usage waits and retries when Bunny answers 429", async () => {
    const { bunny, host, sleep } = seeded();
    bunny.throttled.set("g1", 1);

    const usage = await host.usage({ orgIds: ["org_1"], ...period });

    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(1000);
    expect(usage.org_1!.deliveredSeconds).toBe(120);
  });

  it("gives up when Bunny keeps answering 429", async () => {
    const { bunny, host, sleep } = seeded();
    bunny.throttled.set("g1", 100);

    expect(await host.usage({ orgIds: ["org_1"], ...period })).toEqual({
      org_1: { deliveredSeconds: null, storedSeconds: null, storedBytes: 1500 },
    });
    expect(sleep.mock.calls).toEqual([[1000], [2000], [4000], [5000], [5000]]);
  });

  it("waits as long as Retry-After says, up to five seconds", async () => {
    const sleep = vi.fn(async () => {});
    let calls = 0;
    const host = new BunnyStreamVideoHost(CONFIG, {
      sleep,
      fetch: (async () => {
        calls += 1;
        return calls === 1
          ? new Response(null, { status: 429, headers: { "Retry-After": "3" } })
          : calls === 2
            ? new Response(null, { status: 429, headers: { "Retry-After": "3600" } })
            : json({ totalItems: 0, currentPage: 1, itemsPerPage: 1000, items: [] });
      }) as typeof fetch,
    });

    await host.usage({ orgIds: ["org_1"], ...period });

    expect(sleep.mock.calls).toEqual([[3000], [5000]]);
  });

  const LAST_START_MS = 590_000;

  function clocked(lateFrom: (url: URL) => boolean, options: { pageSize?: number } = {}) {
    const bunny = fakeBunny(options);
    const sleep = vi.fn(async () => {});
    let elapsed = 0;
    const host = new BunnyStreamVideoHost(CONFIG, {
      sleep,
      now: () => new Date(NOW.getTime() + elapsed),
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const answer = bunny.fetch(input, init);
        if (lateFrom(new URL(String(input)))) {
          elapsed = LAST_START_MS;
        }
        return answer;
      }) as typeof fetch,
    });
    const small = bunny.addCollection("org_2", 200);
    const large = bunny.addCollection("org_1", 100);
    for (let i = 0; i < 14; i += 1) {
      bunny.addVideo({
        collectionId: i < 2 ? small.guid : large.guid,
        watchTimeChart: { "2026-09-30T00:00:00Z": 10 },
      });
    }
    const usage = (orgIds = ["org_1", "org_2", "org_3"]) => host.usage({ orgIds, ...period });
    return { bunny, sleep, usage };
  }

  const nothing = { deliveredSeconds: 0, storedSeconds: null, storedBytes: 0 };

  it("reports null, never a partial sum, for an org whose videos were not all read in time", async () => {
    const { bunny, usage } = clocked((url) => url.searchParams.get("videoGuid") === "g3");

    expect(await usage(["org_2", "org_1", "org_3"])).toEqual({
      org_1: { deliveredSeconds: null, storedSeconds: null, storedBytes: 100 },
      org_2: { deliveredSeconds: 20, storedSeconds: null, storedBytes: 200 },
      org_3: nothing,
    });
    expect(statisticsOf(bunny.requests)).toHaveLength(3);
  });

  it("reads the first orgs of the given order before the deadline", async () => {
    const readInTime = async (orgIds: string[]) => {
      let started = 0;
      const { bunny, usage } = clocked((url) => {
        started += url.pathname.endsWith("/statistics") ? 1 : 0;
        return started === 12;
      });
      const answer = await usage(orgIds);
      expect(statisticsOf(bunny.requests)).toHaveLength(12);
      return answer;
    };

    expect(await readInTime(["org_1", "org_2", "org_3"])).toEqual({
      org_1: { deliveredSeconds: 120, storedSeconds: null, storedBytes: 100 },
      org_2: { deliveredSeconds: null, storedSeconds: null, storedBytes: 200 },
      org_3: nothing,
    });
    expect(await readInTime(["org_2", "org_1", "org_3"])).toEqual({
      org_1: { deliveredSeconds: null, storedSeconds: null, storedBytes: 100 },
      org_2: { deliveredSeconds: 20, storedSeconds: null, storedBytes: 200 },
      org_3: nothing,
    });
  });

  async function timed(
    orgIds: string[],
    videosPerOrg: number,
    latency: { list: number; statistics: number },
    pageSize = Infinity,
  ) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: NOW });
    try {
      const inFlight = { now: 0, max: 0 };
      let calls = 0;
      const collections = [...orgIds]
        .sort()
        .map((name) => ({ guid: `col-${name}`, name, totalSize: 100 }));
      const host = new BunnyStreamVideoHost(CONFIG, {
        requestTimeoutMs: 10_000,
        fetch: (async (input: string | URL | Request) => {
          const url = new URL(String(input));
          const kind = url.pathname.split("/").pop();
          calls += 1;
          inFlight.now += 1;
          inFlight.max = Math.max(inFlight.max, inFlight.now);
          const wait = kind === "statistics" ? latency.statistics : latency.list;
          await new Promise((resolve) => setTimeout(resolve, wait));
          inFlight.now -= 1;
          if (kind === "statistics") {
            return json({ watchTimeChart: { "2026-09-30T00:00:00Z": 10 } });
          }
          const items =
            kind === "collections"
              ? collections
              : Array.from({ length: videosPerOrg }, (_, i) => ({
                  guid: `${url.searchParams.get("collection")}-${i}`,
                }));
          const first = (Number(url.searchParams.get("page")) - 1) * pageSize || 0;
          return json({ totalItems: items.length, items: items.slice(first, first + pageSize) });
        }) as typeof fetch,
      });
      let end = 0;
      const usage = host.usage({ orgIds, ...period }).finally(() => (end = Date.now()));
      while (end === 0) {
        await vi.advanceTimersByTimeAsync(100);
      }
      return { usage: await usage, calls, inFlight, took: end - NOW.getTime() };
    } finally {
      vi.useRealTimers();
    }
  }

  const manyOrgs = (count: number) =>
    Array.from({ length: count }, (_, i) => `org_${String(i).padStart(3, "0")}`);

  it("keeps five calls in flight across orgs with few videos each", async () => {
    const orgIds = manyOrgs(100);
    const { usage, calls, inFlight, took } = await timed(orgIds, 2, {
      list: 100,
      statistics: 100,
    });

    expect(usage).toEqual(Object.fromEntries(orgIds.map((orgId) => [orgId, figures(20)])));
    expect(calls).toBe(1 + 100 * 3);
    expect(inFlight.max).toBe(5);
    expect(took).toBeLessThanOrEqual(100 * (1 + (100 * 3) / 5 + 2));
  });

  it("finishes the first orgs of the given order when the lists alone would outlast the run", async () => {
    const inOrder = manyOrgs(500);

    for (const orgIds of [inOrder, [...inOrder].reverse()]) {
      const { usage } = await timed(orgIds, 2, { list: 8000, statistics: 1000 });
      const finished = orgIds.filter((orgId) => usage[orgId]!.deliveredSeconds !== null);
      expect(finished.length).toBeGreaterThan(200);
      expect(finished.length).toBeLessThan(400);
      expect(finished).toEqual(orgIds.slice(0, finished.length));
      expect(usage[orgIds.at(-1)!]).toEqual(figures(null));
    }
  });

  it("reads the videos of a page while the next page is listed", async () => {
    const { usage, calls, inFlight, took } = await timed(
      ["org_1"],
      40,
      { list: 1000, statistics: 1000 },
      10,
    );

    expect(usage).toEqual({ org_1: figures(400) });
    expect(calls).toBe(1 + 4 + 40);
    expect(inFlight.max).toBe(5);
    expect(took).toBeLessThanOrEqual(11_500);
  });

  it("returns at once when the deadline leaves many videos unread", async () => {
    const items = Array.from({ length: 200_000 }, (_, i) => ({ guid: `g${i}` }));
    let elapsed = 0;
    let reads = 0;
    let deadlineAt = 0;
    const host = new BunnyStreamVideoHost(CONFIG, {
      now: () => new Date(NOW.getTime() + elapsed),
      fetch: (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("/collections")) {
          return json({ totalItems: 1, items: [{ guid: "c1", name: "org_1", totalSize: 100 }] });
        }
        if (url.pathname.endsWith("/videos")) {
          return json({ totalItems: items.length, items });
        }
        reads += 1;
        elapsed = LAST_START_MS;
        deadlineAt = performance.now();
        return json({ watchTimeChart: { "2026-09-30T00:00:00Z": 10 } });
      }) as typeof fetch,
    });

    expect(await host.usage({ orgIds: ["org_1"], ...period })).toEqual({ org_1: figures(null) });
    expect(performance.now() - deadlineAt).toBeLessThan(500);
    expect(reads).toBe(1);
  }, 60_000);

  it("reports unknown watch time when the videos were not all listed in time", async () => {
    const { bunny, usage } = clocked((url) => url.pathname.endsWith("/videos"));

    expect(await usage()).toEqual({
      org_1: { deliveredSeconds: null, storedSeconds: null, storedBytes: 100 },
      org_2: { deliveredSeconds: null, storedSeconds: null, storedBytes: 200 },
      org_3: nothing,
    });
    expect(bunny.requests.map((r) => r.url.pathname)).toEqual([
      "/library/1234/collections",
      "/library/1234/videos",
    ]);
  });

  it("reports both figures unknown when the collections were not all listed in time", async () => {
    const { bunny, usage } = clocked((url) => url.pathname.endsWith("/collections"), {
      pageSize: 1,
    });
    const unknown = { deliveredSeconds: null, storedSeconds: null, storedBytes: null };

    expect(await usage()).toEqual({ org_1: unknown, org_2: unknown, org_3: unknown });
    expect(bunny.requests).toHaveLength(1);
  });

  it("does not wait for a retry that could only start after the deadline", async () => {
    let elapsed = 0;
    const sleep = vi.fn(async () => {});
    let calls = 0;
    const host = new BunnyStreamVideoHost(CONFIG, {
      sleep,
      now: () => new Date(NOW.getTime() + elapsed),
      fetch: (async () => {
        calls += 1;
        elapsed = LAST_START_MS - 1000;
        return new Response(null, { status: 429, headers: { "Retry-After": "3600" } });
      }) as typeof fetch,
    });

    expect(await host.usage({ orgIds: ["org_1"], ...period })).toEqual({
      org_1: { deliveredSeconds: null, storedSeconds: null, storedBytes: null },
    });
    expect(sleep).not.toHaveBeenCalled();
    expect(calls).toBe(1);
  });

  function faulty(
    fault: (url: URL) => number | "network" | Response | undefined,
    options: { pageSize?: number } = {},
  ) {
    const bunny = fakeBunny(options);
    const sleep = vi.fn(async () => {});
    const sent: URL[] = [];
    const host = new BunnyStreamVideoHost(CONFIG, {
      sleep,
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        sent.push(url);
        const broken = fault(url);
        if (broken === "network") {
          throw new TypeError("fetch failed");
        }
        if (broken instanceof Response) {
          return broken;
        }
        return broken ? new Response(null, { status: broken }) : bunny.fetch(input, init);
      }) as typeof fetch,
    });
    const orgs = (counts: Record<string, number>, orgIds = Object.keys(counts)) => {
      for (const [name, count] of Object.entries(counts)) {
        const collection = bunny.addCollection(name, 100);
        for (let i = 0; i < count; i += 1) {
          bunny.addVideo({
            collectionId: collection.guid,
            watchTimeChart: { "2026-09-30T00:00:00Z": 10 },
          });
        }
      }
      return host.usage({ orgIds, ...period });
    };
    const statistics = () =>
      sent
        .filter((url) => url.pathname.endsWith("/statistics"))
        .map((url) => url.searchParams.get("videoGuid")!);
    const lists = () => sent.filter((url) => url.pathname.endsWith("/videos"));
    return { bunny, orgs, sleep, sent, statistics, lists };
  }

  const singles = (prefix: string, count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`${prefix}_${i + 1}`, 1]));
  const askedTwice = (guids: string[]) =>
    [...new Set(guids)].filter((guid) => guids.indexOf(guid) !== guids.lastIndexOf(guid));

  it("reads no further statistics for an org whose delivered figure is unknown", async () => {
    const { orgs, statistics } = faulty((url) => {
      const guid = statisticsGuid(url);
      return guid !== undefined && guid <= 20 ? 404 : undefined;
    });

    expect(await orgs({ org_1: 20, org_2: 20 })).toEqual({
      org_1: figures(null),
      org_2: figures(200),
    });
    const ofFirst = statistics().filter((guid) => Number(guid.slice(1)) <= 20);
    expect(new Set(ofFirst).size).toBeLessThanOrEqual(5);
  });

  it("holds an org's reads after a failed one until its list shows whether the video remains", async () => {
    let failed = () => {};
    const readsFailed = new Promise<void>((resolve) => (failed = resolve));
    const statistics: string[] = [];
    const host = new BunnyStreamVideoHost(CONFIG, {
      sleep: async () => {},
      fetch: (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        const guid = url.searchParams.get("videoGuid");
        if (guid !== null) {
          statistics.push(guid);
          if (askedTwice(statistics).length === 4) {
            void settled().then(settled).then(failed);
          }
          return guid.startsWith("a")
            ? new Response(null, { status: 404 })
            : json({ watchTimeChart: { "2026-09-30T00:00:00Z": 10 } });
        }
        if (url.pathname.endsWith("/collections")) {
          const items = ["a", "b"].map((id) => ({ guid: id, name: `org_${id}`, totalSize: 100 }));
          return json({ totalItems: 2, items });
        }
        const collection = url.searchParams.get("collection")!;
        const page = Number(url.searchParams.get("page"));
        if (collection === "a" && page === 2) {
          await readsFailed;
        }
        const items = Array.from({ length: 20 }, (_, i) => ({ guid: `${collection}${page}-${i}` }));
        return json({ totalItems: collection === "a" ? 40 : 20, items });
      }) as typeof fetch,
    });

    expect(await host.usage({ orgIds: ["org_a", "org_b"], ...period })).toEqual({
      org_a: figures(null),
      org_b: figures(200),
    });
    expect(new Set(statistics.filter((guid) => guid.startsWith("a"))).size).toBeLessThanOrEqual(5);
  });

  it("reads no statistics of an org's second collection once its first cannot be listed", async () => {
    const { bunny, orgs, statistics } = faulty((url) =>
      url.searchParams.get("collection") === "col-1" ? 500 : undefined,
    );
    const first = bunny.addCollection("org_1", 100);
    bunny.addVideo({ collectionId: first.guid });
    const usage = orgs({ org_1: 30, org_2: 1 });

    expect(await usage).toEqual({ org_1: figures(null, null), org_2: figures(10) });
    expect(statistics().length).toBeLessThan(30);
  });

  const figures = (deliveredSeconds: number | null, storedBytes: number | null = 100) => ({
    deliveredSeconds,
    storedSeconds: null,
    storedBytes,
  });

  for (const broken of ["network", 500, 503] as const) {
    it(`retries a statistics read once, then gives only its org up: ${broken}`, async () => {
      const { orgs, sleep, statistics } = faulty((url) =>
        url.searchParams.get("videoGuid") === "g3" ? broken : undefined,
      );

      expect(await orgs({ org_1: 2, org_2: 2, org_3: 2 })).toEqual({
        org_1: figures(20),
        org_2: figures(null),
        org_3: figures(20),
      });
      expect(statistics().filter((guid) => guid === "g3")).toHaveLength(2);
      expect(sleep.mock.calls).toEqual([[1000]]);
    });
  }

  it("keeps the sum when the retry of a read succeeds", async () => {
    let failures = 1;
    const { orgs } = faulty((url) =>
      url.searchParams.get("videoGuid") === "g1" && failures-- > 0 ? "network" : undefined,
    );

    expect(await orgs({ org_1: 2 })).toEqual({ org_1: figures(20) });
  });

  it("gives up both figures of an org whose videos cannot be listed", async () => {
    const { orgs, lists } = faulty((url) =>
      url.searchParams.get("collection") === "col-2" ? 500 : undefined,
    );

    expect(await orgs({ org_1: 2, org_2: 2, org_3: 2 })).toEqual({
      org_1: figures(20),
      org_2: figures(null, null),
      org_3: figures(20),
    });
    expect(lists()).toHaveLength(4);
  });

  it("gives up both figures of an org when a later page of its videos cannot be listed", async () => {
    const { orgs } = faulty(
      (url) =>
        url.searchParams.get("collection") === "col-2" && url.searchParams.get("page") === "2"
          ? 500
          : undefined,
      { pageSize: 3 },
    );

    expect(await orgs({ org_1: 5, org_2: 5, org_3: 5 })).toEqual({
      org_1: figures(50),
      org_2: figures(null, null),
      org_3: figures(50),
    });
  });

  for (const [name, items] of [
    ["an item that is null", [{ guid: "g9" }, null]],
    ["an item without a guid", [{ guid: "g9" }, {}]],
    ["items that are not a list", { guid: "g9" }],
    ["no items", undefined],
  ] as const) {
    it(`gives only its org up for a video list with ${name}`, async () => {
      const bunny = fakeBunny();
      const sent: string[] = [];
      let release = () => {};
      const released = new Promise<void>((resolve) => (release = resolve));
      const host = new BunnyStreamVideoHost(CONFIG, {
        sleep: async () => {},
        fetch: (async (input: string | URL | Request, init?: RequestInit) => {
          const url = new URL(String(input));
          const collection = url.searchParams.get("collection");
          sent.push(collection ?? url.searchParams.get("videoGuid") ?? "collections");
          if (collection === "col-3") {
            await vi.waitFor(() => expect(sent).toEqual(expect.arrayContaining(["g1", "g3"])));
            return json({ totalItems: 2, items });
          }
          if (url.pathname.endsWith("/statistics")) {
            await released;
          }
          return bunny.fetch(input, init);
        }) as typeof fetch,
      });
      for (const org of ["org_1", "org_2", "org_3"]) {
        const { guid } = bunny.addCollection(org, 100);
        for (let i = 0; i < 2; i += 1) {
          bunny.addVideo({ collectionId: guid, watchTimeChart: { "2026-09-30T00:00:00Z": 10 } });
        }
      }
      const usage = host.usage({ orgIds: ["org_1", "org_2", "org_3"], ...period });
      usage.catch(() => {});
      await vi.waitFor(() => expect(sent.filter((guid) => guid === "col-3")).toHaveLength(2));
      for (let i = 0; i < 20; i += 1) {
        await settled();
      }
      release();

      expect(await usage).toEqual({
        org_1: figures(20),
        org_2: figures(20),
        org_3: figures(null, null),
      });
      const atTheEnd = sent.length;
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(sent).toHaveLength(atTheEnd);
      expect(sent).not.toContain("g9");
    });
  }

  const refusedReads: Record<string, () => Response> = {
    "a 400": () => new Response(null, { status: 400 }),
    "a 404": () => new Response(null, { status: 404 }),
    "a 422": () => new Response(null, { status: 422 }),
    "a body that is not JSON": () => new Response("<html>"),
    "a body that is null": () => json(null),
  };

  it("gives only the orgs up whose answers cannot be used", async () => {
    const { orgs, sent } = faulty((url) => {
      if (url.searchParams.get("collection") === "col-1") {
        return 400;
      }
      const guid = statisticsGuid(url);
      if (guid === 3) {
        return new Response("<html>");
      }
      return guid === 5 ? json({ watchTimeChart: { "30/09/2026": 10 } }) : undefined;
    });

    expect(await orgs({ org_1: 2, org_2: 2, org_3: 2, org_4: 2, org_5: 2 })).toEqual({
      org_1: figures(null, null),
      org_2: figures(null),
      org_3: figures(null),
      org_4: figures(20),
      org_5: figures(20),
    });
    expect(sent).toHaveLength(1 + 5 + 8 + 3);
  });

  for (const [name, answer] of Object.entries({
    ...refusedReads,
    "an unknown watch time key": () => json({ watchTimeChart: { "30/09/2026": 10 } }),
    "a watch time key that is no date": () => json({ watchTimeChart: { "2026-13-41": 10 } }),
    "watch time that is no number": () => json({ watchTimeChart: { "2026-09-30": "10" } }),
    "a watch time chart that is a list": () => json({ watchTimeChart: [] }),
    "no watch time chart": () => json({ viewsChart: {} }),
  })) {
    it(`gives only its org's delivered figure up for statistics with ${name}`, async () => {
      const { orgs, sleep, statistics } = faulty((url) =>
        statisticsGuid(url) === 3 ? answer() : undefined,
      );

      expect(await orgs({ org_1: 2, org_2: 2, org_3: 2 })).toEqual({
        org_1: figures(20),
        org_2: figures(null),
        org_3: figures(20),
      });
      expect(statistics().filter((guid) => guid === "g3")).toHaveLength(2);
      expect(sleep.mock.calls).toEqual([[1000]]);
    });
  }

  const unreadablePages: Record<string, () => Response> = {
    ...refusedReads,
    "no count": () => json({ items: [{ guid: "g9" }] }),
  };
  const shortPages: Record<string, () => Response> = {
    "an empty page before the count is reached": () => json({ totalItems: 5, items: [] }),
    "items that are null before the count is reached": () => json({ totalItems: 5, items: null }),
    "missing items before the count is reached": () => json({ totalItems: 5 }),
  };

  for (const [name, answer] of Object.entries({ ...unreadablePages, ...shortPages })) {
    for (const page of ["1", "2"]) {
      it(`gives both figures of an org up for ${name} on page ${page} of its videos`, async () => {
        const { orgs, sent, sleep } = faulty(
          (url) =>
            url.searchParams.get("collection") === "col-2" && url.searchParams.get("page") === page
              ? answer()
              : undefined,
          { pageSize: 3 },
        );

        expect(await orgs({ org_1: 5, org_2: 5, org_3: 5 })).toEqual({
          org_1: figures(50),
          org_2: figures(null, null),
          org_3: figures(50),
        });
        const asked = sent.filter((url) => url.searchParams.get("collection") === "col-2");
        expect(asked.map((url) => url.searchParams.get("page"))).toEqual(
          page === "1" ? ["1", "1"] : name in shortPages ? ["1", "2", "1", "2"] : ["1", "2", "2"],
        );
        expect(sleep.mock.calls).toEqual(name in shortPages ? [] : [[1000]]);
      });
    }

    it(`fails for ${name} in the list of collections, after one retry`, async () => {
      const { orgs, sent } = faulty((url) =>
        url.pathname.endsWith("/collections") ? answer() : undefined,
      );

      await expect(orgs({ org_1: 1 })).rejects.toThrow();
      expect(sent).toHaveLength(2);
    });
  }

  it("keeps the figures when the retry of an empty page brings its videos", async () => {
    let empty = 1;
    const { orgs } = faulty(
      (url) =>
        url.searchParams.get("collection") === "col-1" &&
        url.searchParams.get("page") === "2" &&
        empty-- > 0
          ? json({ totalItems: 5, items: [] })
          : undefined,
      { pageSize: 3 },
    );

    expect(await orgs({ org_1: 5 })).toEqual({ org_1: figures(50) });
  });

  it("stops at the tenth answer that cannot be used", async () => {
    const answers = Object.values(refusedReads);
    const { orgs, statistics, lists } = faulty((url) => {
      const guid = statisticsGuid(url);
      if (guid !== undefined && guid > 1) {
        return answers[guid % answers.length]!();
      }
      return url.searchParams.get("collection") === "col-2"
        ? json({ totalItems: 5, items: [] })
        : undefined;
    });

    const usage = await orgs({ org_1: 1, org_2: 5, ...singles("bad", 30), org_4: 2 });

    expect(usage.org_1).toEqual(figures(10));
    expect(usage.org_2).toEqual(figures(null, null));
    for (const org of [...Object.keys(singles("bad", 30)), "org_4"]) {
      expect(usage[org]).toEqual(figures(null));
    }
    expect(lists().length).toBeLessThan(25);
    expect(askedTwice(statistics())).toHaveLength(9);
  });

  it("fails when the list of collections cannot be read, after one retry", async () => {
    const sent: string[] = [];
    const host = new BunnyStreamVideoHost(CONFIG, {
      sleep: async () => {},
      fetch: (async (input: string | URL | Request) => {
        sent.push(String(input));
        return json({ totalItems: 1, items: [null] });
      }) as typeof fetch,
    });

    await expect(host.usage({ orgIds: ["org_1"], ...period })).rejects.toThrow(
      "Bunny Stream answered a list that cannot be read: read usage",
    );
    expect(sent).toHaveLength(2);
  });

  it("throws when the collections cannot be listed, after one retry", async () => {
    const { orgs, sent } = faulty(() => 502);

    await expect(orgs({ org_1: 1 })).rejects.toThrow("502");
    expect(sent).toHaveLength(2);
  });

  for (const [path, status] of [
    ["/collections", 401],
    ["/collections", 403],
    ["/videos", 401],
    ["/videos", 403],
    ["/statistics", 401],
    ["/statistics", 403],
  ] as const) {
    it(`throws at once on ${status} from ${path}`, async () => {
      const { orgs, sleep, sent } = faulty((url) =>
        url.pathname.endsWith(path) ? status : undefined,
      );

      await expect(orgs({ org_1: 1 })).rejects.toThrow(`answered ${status}: read usage`);
      expect(sent.filter((url) => url.pathname.endsWith(path))).toHaveLength(1);
      expect(sleep).not.toHaveBeenCalled();
    });
  }

  it("stops reading statistics at the tenth failed read", async () => {
    const { orgs, statistics } = faulty((url) =>
      url.pathname.endsWith("/statistics") && url.searchParams.get("videoGuid") !== "g1"
        ? 500
        : undefined,
    );

    const usage = await orgs({ org_1: 1, ...singles("bad", 40), org_2: 2 });

    expect(usage.org_1).toEqual(figures(10));
    for (const org of [...Object.keys(singles("bad", 40)), "org_2"]) {
      expect(usage[org]).toEqual(figures(null));
    }
    expect(askedTwice(statistics())).toHaveLength(10);
    expect(new Set(statistics()).size).toBeLessThanOrEqual(15);
  });

  it("reads the first orgs of the given order before the tenth failed read", async () => {
    const counts = { org_1: 2, ...singles("bad", 30), org_3: 2 };
    const readBeforeFailures = async (orgIds: string[]) => {
      const { orgs } = faulty((url) => {
        const guid = statisticsGuid(url);
        return guid !== undefined && guid > 2 && guid <= 32 ? 500 : undefined;
      });
      const { org_1, org_3 } = await orgs(counts, orgIds);
      return { org_1, org_3 };
    };

    expect(await readBeforeFailures(Object.keys(counts))).toEqual({
      org_1: figures(20),
      org_3: figures(null),
    });
    expect(await readBeforeFailures(Object.keys(counts).reverse())).toEqual({
      org_1: figures(null),
      org_3: figures(20),
    });
  });

  it("stops listing videos at the tenth failed read", async () => {
    const { orgs, lists, statistics } = faulty((url) =>
      url.pathname.endsWith("/videos") ? "network" : undefined,
    );
    const counts = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`org_${i + 1}`, 1]));

    const usage = await orgs(counts);

    expect(lists()).toHaveLength(20);
    expect(statistics()).toEqual([]);
    expect(usage.org_10).toEqual(figures(null, null));
    expect(usage.org_11).toEqual(figures(null));
    expect(usage.org_12).toEqual(figures(null));
  });

  it("reads the orgs after one whose videos cannot be listed, up to the tenth failed read", async () => {
    const failing = [2, 3, 4, 5, 6, 7, 8, 9, 10, 40];
    const { orgs, lists } = faulty((url) =>
      failing.some((org) => url.searchParams.get("collection") === `col-${org}`) ? 500 : undefined,
    );
    const counts = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`org_${i + 1}`, 2]));

    const usage = await orgs(counts);

    for (const org of [1, ...Array.from({ length: 25 }, (_, i) => i + 11)]) {
      expect(usage[`org_${org}`]).toEqual(figures(20));
    }
    for (const org of failing) {
      expect(usage[`org_${org}`]).toEqual(figures(null, null));
    }
    for (const org of [60, 70, 80]) {
      expect(usage[`org_${org}`]).toEqual(figures(null));
      expect(lists().some((url) => url.searchParams.get("collection") === `col-${org}`)).toBe(
        false,
      );
    }
  });

  for (const failures of [6, 9]) {
    it(`reads five at a time again after ${failures} failed reads`, async () => {
      const { bunny, orgs, statistics } = faulty((url) => {
        const guid = statisticsGuid(url);
        if (guid === 30) {
          bunny.inFlight.max = 0;
        }
        return guid !== undefined && guid % 2 === 0 && guid <= failures * 2 ? 500 : undefined;
      });

      const usage = await orgs({ ...singles("org", 20), big: 60 });

      expect(usage.big).toEqual(figures(600));
      for (let org = 1; org <= 20; org += 1) {
        const failed = org % 2 === 0 && org <= failures * 2;
        expect(usage[`org_${org}`]).toEqual(figures(failed ? null : 10));
      }
      expect(bunny.inFlight.max).toBe(5);
      expect(statistics()).toHaveLength(80 + failures);
    });
  }

  it("never lets an eleventh read fail when reads fail again after a recovery", async () => {
    const { orgs, statistics } = faulty((url) => {
      const guid = statisticsGuid(url);
      return guid !== undefined && (guid <= 9 || guid > 30) ? 500 : undefined;
    });

    const usage = await orgs({ ...singles("bad", 9), org_2: 21, ...singles("late", 30) });

    expect(usage.org_2).toEqual(figures(210));
    for (const org of Object.keys({ ...singles("bad", 9), ...singles("late", 30) })) {
      expect(usage[org]).toEqual(figures(null));
    }
    expect(askedTwice(statistics())).toHaveLength(10);
    expect(new Set(statistics()).size).toBeLessThanOrEqual(35);
  });

  it("repeats a read that waited for another read's last attempt to succeed", async () => {
    const seen = new Set<number>();
    const { orgs, statistics } = faulty((url) => {
      const guid = statisticsGuid(url);
      if (guid === undefined || (guid > 9 && guid <= 30)) {
        return undefined;
      }
      const first = !seen.has(guid);
      seen.add(guid);
      return guid <= 9 || first ? 500 : undefined;
    });

    const usage = await orgs({ ...singles("bad", 9), org_2: 21, org_3: 20 });

    expect(usage.org_2).toEqual(figures(210));
    expect(usage.org_3).toEqual(figures(200));
    for (const org of Object.keys(singles("bad", 9))) {
      expect(usage[org]).toEqual(figures(null));
    }
    expect(statistics()).toHaveLength(18 + 21 + 40);
  });

  function refusedWhileOthersWait(sleep?: (ms: number) => Promise<void>) {
    const sent: string[] = [];
    let refuse = () => {};
    let failLate = () => {};
    const refused = new Promise<void>((resolve) => (refuse = resolve));
    const late = new Promise<void>((resolve) => (failLate = resolve));
    const host = new BunnyStreamVideoHost(CONFIG, {
      ...(sleep && { sleep }),
      now: () => NOW,
      fetch: (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("/collections")) {
          return json({ totalItems: 1, items: [{ guid: "c1", name: "org_1", totalSize: 1 }] });
        }
        if (url.pathname.endsWith("/videos")) {
          const items = Array.from({ length: 20 }, (_, i) => ({ guid: `g${i + 1}` }));
          return json({ totalItems: 20, items });
        }
        const guid = url.searchParams.get("videoGuid")!;
        sent.push(guid);
        if (guid === "g1") {
          await refused;
          return new Response(null, { status: 403 });
        }
        if (guid === "g2") {
          await late;
        }
        return new Response(null, { status: guid === "g3" ? 429 : 500 });
      }) as typeof fetch,
    });
    const usage = host.usage({ orgIds: ["org_1"], ...period });
    return { sent, usage, refuse: () => refuse(), failLate: () => failLate() };
  }

  it("sends nothing more once a read was refused, not even for a read waiting to retry", async () => {
    const wakes: (() => void)[] = [];
    const sleep = vi.fn(() => new Promise<void>((resolve) => wakes.push(resolve)));
    const { sent, usage, refuse, failLate } = refusedWhileOthersWait(sleep);
    await vi.waitFor(() => expect(wakes).toHaveLength(3));

    refuse();
    await expect(usage).rejects.toThrow("answered 403: read usage");
    failLate();
    await settled();
    for (const wake of wakes) {
      wake();
    }
    await settled();

    expect(sent).toEqual(["g1", "g2", "g3", "g4", "g5"]);
    expect(sleep).toHaveBeenCalledTimes(3);
  });

  it("leaves no retry timer behind once a read was refused", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { sent, usage, refuse, failLate } = refusedWhileOthersWait();
      const outcome = expect(usage).rejects.toThrow("answered 403: read usage");
      while (vi.getTimerCount() < 3) {
        await settled();
      }

      refuse();
      await outcome;
      failLate();
      await settled();

      expect(vi.getTimerCount()).toBe(0);
      expect(sent).toHaveLength(5);
    } finally {
      vi.useRealTimers();
    }
  });

  const fatalAnswers: Record<string, { answer: () => Response; error: string }> = {
    "a 401": { answer: () => new Response(null, { status: 401 }), error: "answered 401" },
    "a 403": { answer: () => new Response(null, { status: 403 }), error: "answered 403" },
    "a 403 whose body never ends": {
      answer: () => new Response(new ReadableStream(), { status: 403 }),
      error: "answered 403",
    },
  };

  async function answeredOnLastAttempt(videos: number, holder: number, answer: () => Response) {
    const sent: number[] = [];
    let respond = () => {};
    const bunny = fakeBunny();
    const host = new BunnyStreamVideoHost(CONFIG, {
      sleep: async () => {},
      requestTimeoutMs: 1000,
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const guid = statisticsGuid(new URL(String(input)));
        if (guid === undefined) {
          return bunny.fetch(input, init);
        }
        sent.push(guid);
        if (guid === holder && sent.filter((other) => other === guid).length === 2) {
          await new Promise<void>((resolve) => (respond = resolve));
          return answer();
        }
        const first = guid - ((guid - 1) % 3);
        while (guid <= 9 && ![first, first + 1, first + 2].every((other) => sent.includes(other))) {
          await settled();
        }
        return guid <= 9 || guid >= holder
          ? new Response(null, { status: 500 })
          : bunny.fetch(input, init);
      }) as typeof fetch,
    });
    const counts = { bad_1: 3, bad_2: 3, bad_3: 3, org_1: videos - 9 };
    for (const [name, count] of Object.entries(counts)) {
      const collection = bunny.addCollection(name, 100);
      for (let i = 0; i < count; i += 1) {
        bunny.addVideo({ collectionId: collection.guid });
      }
    }
    const usage = host.usage({ orgIds: Object.keys(counts), ...period });
    usage.catch(() => {});
    await vi.waitFor(() => expect(sent.filter((guid) => guid === holder)).toHaveLength(2));
    for (let i = 0; i < 20; i += 1) {
      await settled();
    }
    return { sent, usage, respond: () => respond() };
  }

  for (const [name, { answer, error }] of Object.entries(fatalAnswers)) {
    it(`sends no waiting retry after ${name} on a last attempt`, async () => {
      const { sent, usage, respond } = await answeredOnLastAttempt(22, 21, answer);
      expect(sent).toHaveLength(9 * 2 + 11 + 2 + 1);

      respond();
      await expect(usage).rejects.toThrow(error);
      await settled();

      expect(sent).toHaveLength(9 * 2 + 11 + 2 + 1);
      expect(sent.filter((guid) => guid === 22)).toHaveLength(1);
    });

    it(`starts no waiting video after ${name} on a last attempt`, async () => {
      const { sent, usage, respond } = await answeredOnLastAttempt(30, 11, answer);
      expect(sent).toHaveLength(9 * 2 + 1 + 2);

      respond();
      await expect(usage).rejects.toThrow(error);
      await settled();

      expect(sent).toHaveLength(9 * 2 + 1 + 2);
      expect(Math.max(...sent)).toBe(11);
    });
  }

  for (const [name, answer] of Object.entries(refusedReads)) {
    it(`counts ${name} on a last attempt as the tenth failed read`, async () => {
      const { sent, usage, respond } = await answeredOnLastAttempt(22, 21, answer);

      respond();
      expect((await usage).org_1).toEqual(figures(null));
      await settled();

      expect(sent).toHaveLength(9 * 2 + 11 + 2 + 1);
    });
  }
});
