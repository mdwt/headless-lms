import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ObjectStorage } from "@headless-lms/server";
import type { VideoConfig } from "./config.js";
import { buildVideoHosts } from "./video.js";

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const signingKey = Buffer.from(privateKey).toString("base64");

const cloudflare = {
  accountId: "account",
  apiToken: "token",
  customerCode: "code",
  signingKeyId: "key-id",
  signingKey,
};
const mux = { tokenId: "token-id", tokenSecret: "secret", signingKeyId: "key-id", signingKey };
const bunny = {
  libraryId: "library",
  apiKey: "api-key",
  cdnHostname: "vz-abc123.b-cdn.net",
  tokenKey: "token-key",
};
const mediaconvert = {
  region: "eu-west-1",
  roleArn: "arn:aws:iam::123456789012:role/mediaconvert",
  bucket: "lms",
  cdnUrl: "https://media.example.com/v",
  tokenSecret: "secret",
};

const presignDownload = vi.fn(async ({ key }: { key: string }) => `https://storage.test/${key}`);
const storage = { presignDownload } as unknown as ObjectStorage;

const ids = (config: VideoConfig) => {
  const { video, videoHosts } = buildVideoHosts(config, storage);
  return { video: video?.id, videoHosts: videoHosts.map((host) => host.id) };
};

describe("buildVideoHosts", () => {
  it("the active provider goes in the video slot and the others in videoHosts", () => {
    expect(ids({ active: "mux", cloudflare, mux, bunny, mediaconvert })).toEqual({
      video: "mux",
      videoHosts: ["cloudflare", "bunny", "mediaconvert"],
    });
  });

  it("with storage active every provider goes in videoHosts and the video slot is absent", () => {
    const config: VideoConfig = { active: "storage", cloudflare, mux, bunny, mediaconvert };
    expect(ids(config).videoHosts).toEqual(["cloudflare", "mux", "bunny", "mediaconvert"]);
    expect(buildVideoHosts(config, storage)).not.toHaveProperty("video");
  });

  it("the MediaConvert host is built with the storage adapter", async () => {
    const { video } = buildVideoHosts({ active: "mediaconvert", mediaconvert }, storage);
    const key = "org/org_1/video/asset_1/lesson-1.mp4";
    await expect(
      video!.download!(key, { expiresInSeconds: 60, filename: "Lesson 1.mp4" }),
    ).resolves.toBe(`https://storage.test/${key}`);
    expect(presignDownload).toHaveBeenCalledWith({
      key,
      expiresInSeconds: 60,
      downloadFilename: "Lesson 1.mp4",
    });
  });

  it("a value a provider refuses ends the build and names the option at fault", () => {
    expect(() =>
      buildVideoHosts({ active: "mux", mux: { ...mux, signingKey: "not a key" } }, storage),
    ).toThrow("Mux signingKey");
    expect(() =>
      buildVideoHosts(
        { active: "storage", mediaconvert: { ...mediaconvert, cdnUrl: "media.example.com" } },
        storage,
      ),
    ).toThrow("cdnUrl");
  });
});
