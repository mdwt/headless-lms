import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import type { ObjectStorage } from "@headless-lms/core/types";
import { describe, expect, it } from "vitest";
import { MediaConvertVideoHost } from "./index.js";

const SOURCE = readFileSync(new URL("../../cloudfront/viewer-request.js", import.meta.url), "utf8");
const SECRET = "token-secret-of-at-least-32-bytes";
const PREFIX = "org/org_1/video/asset_1/hls/";
const MANIFEST = `${PREFIX}index.m3u8`;

interface ViewerRequest {
  method: string;
  uri: string;
  querystring: Record<string, { value: string }>;
  headers: Record<string, { value: string }>;
  cookies: Record<string, { value: string }>;
}
type Handler = (event: { request: ViewerRequest }) => Promise<Record<string, unknown>>;

function load(get: (key: string) => Promise<string>, kvs = () => ({ get })): Handler {
  const body = SOURCE.replace(/^import cf from "cloudfront";$/m, "").replace(
    /^import crypto from "crypto";$/m,
    "",
  );
  expect(body).not.toMatch(/^\s*import\b/m);
  return new Function("cf", "crypto", `"use strict";${body}\nreturn handler;`)(
    { kvs },
    crypto,
  ) as Handler;
}

const handler = load(async (key) => {
  if (key !== "video-token-secret") {
    throw new Error("KeyNotFound");
  }
  return SECRET;
});

function sign(payload: unknown, secret = SECRET): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}`;
  return `${signed}.${crypto.createHmac("sha256", secret).update(signed).digest("base64url")}`;
}

function inSeconds(seconds: number): number {
  return Math.floor(Date.now() / 1000) + seconds;
}

const VALID = sign({ exp: inSeconds(3600), p: PREFIX });

function request(uri: string, run: Handler = handler) {
  return run({ request: { method: "GET", uri, querystring: {}, headers: {}, cookies: {} } });
}

const REFUSED = { statusCode: 401, statusDescription: "Unauthorized" };

describe("the CloudFront viewer request function", () => {
  it("rewrites a valid request to the path after the token", async () => {
    expect(await request(`/v/${VALID}/${MANIFEST}`)).toEqual({
      method: "GET",
      uri: "/org/org_1/video/asset_1/hls/index.m3u8",
      querystring: {},
      headers: {},
      cookies: {},
    });
    expect(await request(`/v/${VALID}/${PREFIX}index_1080p_00001.ts`)).toMatchObject({
      uri: "/org/org_1/video/asset_1/hls/index_1080p_00001.ts",
    });
  });

  it("accepts the link the adapter's playback signs", async () => {
    const host = new MediaConvertVideoHost(
      {
        region: "eu-west-1",
        roleArn: "arn:aws:iam::111122223333:role/MediaConvert",
        bucket: "lms",
        cdnUrl: "https://media.example.com/v",
        tokenSecret: SECRET,
      },
      {} as ObjectStorage,
      { client: { send: async () => ({}) } },
    );
    const { url } = await host.playback("org/org_1/video/asset_1/lesson-1.mp4", {
      expiresInSeconds: 3600,
    });
    expect(await request(new URL(url).pathname)).toMatchObject({ uri: `/${MANIFEST}` });
  });

  it("answers 401 for a bad signature, an expired token and a path outside the signed prefix", async () => {
    const forged = sign({ exp: inSeconds(3600), p: PREFIX }, "another-secret");
    expect(await request(`/v/${forged}/${MANIFEST}`)).toEqual(REFUSED);
    const expired = sign({ exp: inSeconds(-1), p: PREFIX });
    expect(await request(`/v/${expired}/${MANIFEST}`)).toEqual(REFUSED);
    for (const path of [
      "org/org_2/video/asset_2/hls/index.m3u8",
      "org/org_1/video/asset_10/hls/index.m3u8",
      "org/org_1/video/asset_1/lesson-1.mp4",
      "org/org_1/video/asset_1/hls",
      "",
    ]) {
      expect(await request(`/v/${VALID}/${path}`)).toEqual(REFUSED);
    }
  });

  it("answers 401 for a payload swapped under another signature", async () => {
    const [header, , signature] = VALID.split(".");
    const payload = Buffer.from(
      JSON.stringify({ exp: inSeconds(3600), p: "org/org_2/video/asset_2/hls/" }),
    ).toString("base64url");
    expect(
      await request(`/v/${header}.${payload}.${signature}/org/org_2/video/asset_2/hls/index.m3u8`),
    ).toEqual(REFUSED);
  });

  it("answers 401 for a signed token without a usable expiry or prefix", async () => {
    for (const payload of [
      { p: PREFIX },
      { exp: "4102444800", p: PREFIX },
      { exp: inSeconds(3600) },
      { exp: inSeconds(3600), p: "" },
      { exp: inSeconds(3600), p: "org/org_1/video/asset_1" },
      null,
    ]) {
      expect(await request(`/v/${sign(payload)}/${MANIFEST}`)).toEqual(REFUSED);
    }
  });

  it("answers 401 for a path without a token", async () => {
    for (const uri of [`/${MANIFEST}`, `/v/${MANIFEST}`, "/v/", "/v", "/", `/v/${VALID}`]) {
      expect(await request(uri)).toEqual(REFUSED);
    }
  });

  it("refuses every traversal form", async () => {
    for (const form of ["..", "//", "\\", "%2e", "%2E", "%2f", "%2F", "%5c", "%5C"]) {
      for (const path of [
        `${PREFIX}${form}index.m3u8`,
        `${PREFIX}${form}/index.m3u8`,
        `${PREFIX}a${form}`,
      ]) {
        expect(await request(`/v/${VALID}/${path}`), path).toEqual(REFUSED);
      }
    }
    expect(await request(`/v/${VALID}/${PREFIX}../../../../org_2/video/asset_2/hls/a.ts`)).toEqual(
      REFUSED,
    );
  });

  it("answers 401 when the KeyValueStore holds no secret", async () => {
    const failing = load(async () => {
      throw new Error("KeyNotFound");
    });
    expect(await request(`/v/${VALID}/${MANIFEST}`, failing)).toEqual(REFUSED);
    const empty = load(async () => "");
    const unsigned = sign({ exp: inSeconds(3600), p: PREFIX }, "");
    expect(await request(`/v/${unsigned}/${MANIFEST}`, empty)).toEqual(REFUSED);
  });

  it("opens the KeyValueStore once, outside the handler", async () => {
    let opened = 0;
    const get = async () => SECRET;
    const run = load(get, () => {
      opened += 1;
      return { get };
    });
    expect(opened).toBe(1);
    await request(`/v/${VALID}/${MANIFEST}`, run);
    await request(`/v/${VALID}/${MANIFEST}`, run);
    expect(opened).toBe(1);
  });

  it("fits the runtime", () => {
    expect(Buffer.byteLength(SOURCE)).toBeLessThanOrEqual(10240);
    expect(SOURCE).toMatch(/^async function handler\(/m);
  });
});
