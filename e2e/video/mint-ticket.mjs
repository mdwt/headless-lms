import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { MinioStorageAdapter } from "../../adapters/storage-minio/dist/index.js";
import { BunnyStreamVideoHost } from "../../adapters/video-bunny/dist/server/index.js";
import { CloudflareStreamVideoHost } from "../../adapters/video-cloudflare/dist/server/index.js";
import { MediaConvertVideoHost } from "../../adapters/video-mediaconvert/dist/server/index.js";
import { MuxVideoHost } from "../../adapters/video-mux/dist/server/index.js";

export const PROVIDERS = ["cloudflare", "mux", "bunny", "mediaconvert"];
export const FILENAME = "module-01-introduction-to-spanish-pronunciation-final-cut-1080p.mp4";
export const MIB = 1024 * 1024;

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export function newId(prefix) {
  return `${prefix}_${[...randomBytes(27)].map((byte) => BASE62[byte % 62]).join("")}`;
}

export function fakeOrigin() {
  return process.env.FAKE_ORIGIN ?? `http://localhost:${process.env.FAKE_PORT ?? 8017}`;
}

export function storageConfig() {
  return {
    endPoint: process.env.STORAGE_ENDPOINT ?? "localhost",
    port: Number(process.env.STORAGE_PORT ?? 8006),
    useSSL: process.env.STORAGE_USE_SSL === "true",
    accessKey: process.env.STORAGE_ACCESS_KEY ?? "minioadmin",
    secretKey: process.env.STORAGE_SECRET_KEY ?? "minioadmin",
    region: process.env.STORAGE_REGION ?? "us-east-1",
    bucket: process.env.STORAGE_BUCKET ?? "vh-e2e-fake",
    uploadExpirySeconds: 300,
  };
}

export async function providerEnv(origin, provider) {
  const response = await fetch(`${origin}/_fake/env/${provider}`);
  if (!response.ok) {
    throw new Error(`the fake at ${origin} answered ${response.status}: ${await response.text()}`);
  }
  return response.json();
}

export function buildHost(provider, env) {
  if (provider === "cloudflare") {
    return new CloudflareStreamVideoHost({
      accountId: env.CLOUDFLARE_STREAM_ACCOUNT_ID,
      apiToken: env.CLOUDFLARE_STREAM_API_TOKEN,
      customerCode: env.CLOUDFLARE_STREAM_CUSTOMER_CODE,
      signingKeyId: env.CLOUDFLARE_STREAM_SIGNING_KEY_ID,
      signingKey: env.CLOUDFLARE_STREAM_SIGNING_KEY,
      webhookSecret: env.CLOUDFLARE_STREAM_WEBHOOK_SECRET,
      apiBaseUrl: env.CLOUDFLARE_STREAM_API_URL,
    });
  }
  if (provider === "mux") {
    return new MuxVideoHost({
      tokenId: env.MUX_TOKEN_ID,
      tokenSecret: env.MUX_TOKEN_SECRET,
      signingKeyId: env.MUX_SIGNING_KEY_ID,
      signingKey: env.MUX_SIGNING_KEY,
      webhookSecret: env.MUX_WEBHOOK_SECRET,
      apiBaseUrl: env.MUX_API_URL,
    });
  }
  if (provider === "bunny") {
    return new BunnyStreamVideoHost({
      libraryId: env.BUNNY_STREAM_LIBRARY_ID,
      apiKey: env.BUNNY_STREAM_API_KEY,
      cdnHostname: env.BUNNY_STREAM_CDN_HOSTNAME,
      tokenKey: env.BUNNY_STREAM_TOKEN_KEY,
      webhookKey: env.BUNNY_STREAM_WEBHOOK_KEY,
      apiBaseUrl: env.BUNNY_STREAM_API_URL,
      cdnBaseUrl: env.BUNNY_STREAM_CDN_URL,
    });
  }
  if (provider === "mediaconvert") {
    process.env.AWS_ACCESS_KEY_ID = env.AWS_ACCESS_KEY_ID;
    process.env.AWS_SECRET_ACCESS_KEY = env.AWS_SECRET_ACCESS_KEY;
    const storage = storageConfig();
    return new MediaConvertVideoHost(
      {
        region: env.AWS_MEDIACONVERT_REGION,
        roleArn: env.AWS_MEDIACONVERT_ROLE_ARN,
        bucket: storage.bucket,
        cdnUrl: env.AWS_MEDIACONVERT_CDN_URL,
        tokenSecret: env.AWS_MEDIACONVERT_TOKEN_SECRET,
        eventsKey: env.AWS_MEDIACONVERT_EVENTS_KEY,
        endpoint: env.AWS_MEDIACONVERT_ENDPOINT,
      },
      new MinioStorageAdapter(storage),
    );
  }
  throw new Error(`unknown provider "${provider}" (expected one of ${PROVIDERS.join(", ")})`);
}

export function uploadInput(size, orgId = newId("org")) {
  const assetId = newId("ast");
  return {
    orgId,
    assetId,
    filename: FILENAME,
    contentType: "video/mp4",
    size,
    storageKey: `org/${orgId}/video/${assetId}/${FILENAME}`,
  };
}

export function ticketFrom({ upload }) {
  const { url, ...rest } = upload;
  return { ...rest, uploadUrl: url };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [provider, size = String(20 * MIB)] = process.argv.slice(2);
  const host = buildHost(provider, await providerEnv(fakeOrigin(), provider));
  const input = uploadInput(Number(size));
  const plan = await host.createUpload(input);
  const { orgId, assetId } = input;
  console.log(
    JSON.stringify({ provider, orgId, assetId, key: plan.key, ticket: ticketFrom(plan) }),
  );
}
