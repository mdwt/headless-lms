import nodeCrypto, {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  verify,
} from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const HARNESS = join(ROOT, "e2e/video/harness");
const VIEWER_REQUEST = join(ROOT, "adapters/video-mediaconvert/cloudfront/viewer-request.js");
const TUS_BROWSER_BUILD = join(ROOT, "adapters/video-bunny/node_modules/tus-js-client/dist/tus.js");

const KIB = 1024;
const MIB = 1024 * KIB;
const GRANULE = 256 * KIB;
const DEFAULT_DURATION = 780;
const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const CONTENT_TYPES = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  m3u8: "application/vnd.apple.mpegurl",
  ts: "video/mp2t",
  m4s: "video/iso.segment",
  mp4: "video/mp4",
};

const TUS_REQUEST_HEADERS = [
  "content-type",
  "tus-resumable",
  "upload-length",
  "upload-metadata",
  "upload-offset",
  "x-http-method-override",
  "x-requested-with",
];
const TUS_RESPONSE_HEADERS = [
  "Location",
  "Tus-Extension",
  "Tus-Max-Size",
  "Tus-Resumable",
  "Tus-Version",
  "Upload-Length",
  "Upload-Metadata",
  "Upload-Offset",
];
const BUNNY_UPLOAD_HEADERS = [
  "authorizationsignature",
  "authorizationexpire",
  "videoid",
  "libraryid",
];

const ACCOUNT = {
  cloudflare: {
    accountId: "d467d4f0fcbcd9791b613bc3a9599cdc",
    apiToken: "fake-cloudflare-token-Kx7vQ2mN9pR4sT6wY8zA",
    customerCode: "m033z5x00ks6nunl",
    signingKeyId: "8f926b2b01f383510025a78a4dcbf6a0",
    webhookSecret: "85011ed3a913c6ad5f9cf6c5573cc0a7",
  },
  mux: {
    tokenId: "3f0a1b52-7c1e-4d0e-9a55-1f0f4a2c9d11",
    tokenSecret: "fake-mux-secret-Zq1Xw2Ce3Rv4Tb5Yn6Um7Ik8Ol9Pa0Sd",
    signingKeyId: "LV02601D01hPaIyYYyJYrZt1sVUwqjrAKOMnbWVDZ02lH00",
    webhookSecret: "ea1c9bqhdq0ksvs2d4o7hsvqv1vdqjhk",
  },
  bunny: {
    libraryId: "359417",
    apiKey: "5b1f3c7e-0d2a-4c6b-9e8f2a7d4c1b-3e5a-4f7c",
    cdnHostname: "vz-6a1f0c2e-9b7.b-cdn.net",
    tokenKey: "2c9d7a41-6e3b-4f58-8a10-d5b7c3e9f264",
    webhookKey: "9e4a6d20-7b1c-4835-a6f92c0e8d5b-1a7f-4c63",
  },
  mediaconvert: {
    region: "eu-west-1",
    account: "111122223333",
    tokenSecret: "fake-token-secret-7Jm0eZ5tQvB3nYxW8rKcL2dHsP6gUaFi",
    eventsKey: "fake-events-key-4uTq9XcVb2NmLk7JhGf",
  },
};

const DAY_SECONDS = 86400;
const SIGNATURE_HEADERS = {
  cloudflare: "webhook-signature",
  mux: "mux-signature",
  bunny: "x-bunnystream-signature",
  mediaconvert: "x-video-events-key",
};
export const FORGERIES = {
  cloudflare: ["signature", "body", "unsigned", "old"],
  mux: ["signature", "body", "unsigned", "old"],
  bunny: ["signature", "body", "unsigned"],
  mediaconvert: ["signature", "unsigned"],
};

class Refusal extends Error {
  constructor(status, body, headers = {}) {
    super(`${status}`);
    this.status = status;
    this.body = body;
    this.headers = headers;
  }
}

function token(length) {
  return [...randomBytes(length)].map((byte) => BASE62[byte % 62]).join("");
}

function hex(length) {
  return randomBytes(length / 2).toString("hex");
}

function hmac(key, ...parts) {
  const mac = createHmac("sha256", key);
  for (const part of parts) {
    mac.update(part);
  }
  return mac;
}

function unixNow() {
  return Math.floor(Date.now() / 1000);
}

function parseJson(text) {
  try {
    const value = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

class Received {
  constructor(size) {
    this.size = size;
    this.marked = false;
    this.faults = [];
    this.count = 0;
    this.hash = createHash("sha256");
  }

  get complete() {
    return this.size !== null && this.count >= this.size;
  }

  append(bytes) {
    this.count += bytes.length;
    this.hash.update(bytes);
  }

  mark() {
    this.size ??= 0;
    this.count = this.size;
    this.marked = true;
  }

  report() {
    return {
      bytes: this.count,
      size: this.size,
      complete: this.complete,
      sha256: this.marked ? null : this.hash.copy().digest("hex"),
    };
  }
}

function bucketFromEnvironment() {
  const secure = process.env.STORAGE_USE_SSL === "true";
  const host = `${process.env.STORAGE_ENDPOINT ?? "localhost"}:${process.env.STORAGE_PORT ?? 8006}`;
  const region = process.env.STORAGE_REGION ?? "us-east-1";
  const accessKey = process.env.STORAGE_ACCESS_KEY ?? "minioadmin";
  const secretKey = process.env.STORAGE_SECRET_KEY ?? "minioadmin";
  const name = process.env.STORAGE_BUCKET ?? "vh-e2e-fake";

  const encode = (part) =>
    encodeURIComponent(part).replace(
      /[!'()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    );

  async function send(method, key, { body, headers = {}, query = {} } = {}) {
    const search = Object.keys(query)
      .sort()
      .map((param) => `${encode(param)}=${encode(query[param])}`)
      .join("&");
    const path = `/${[name, ...key.split("/")].filter(Boolean).map(encode).join("/")}`;
    const at = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
    const scope = `${at.slice(0, 8)}/${region}/s3/aws4_request`;
    const signed = { host, "x-amz-content-sha256": "UNSIGNED-PAYLOAD", "x-amz-date": at };
    const names = Object.keys(signed).join(";");
    const canonical = [
      method,
      path,
      search,
      ...Object.entries(signed).map(([header, value]) => `${header}:${value}`),
      "",
      names,
      "UNSIGNED-PAYLOAD",
    ].join("\n");
    const digest = createHash("sha256").update(canonical).digest("hex");
    const key4 = [...scope.split("/")].reduce(
      (secret, part) => hmac(secret, part).digest(),
      `AWS4${secretKey}`,
    );
    const signature = hmac(key4, ["AWS4-HMAC-SHA256", at, scope, digest].join("\n")).digest("hex");
    return fetch(`${secure ? "https" : "http"}://${host}${path}${search && `?${search}`}`, {
      method,
      headers: {
        ...headers,
        "x-amz-content-sha256": signed["x-amz-content-sha256"],
        "x-amz-date": at,
        authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names}, Signature=${signature}`,
      },
      ...(body === undefined ? {} : { body }),
    });
  }

  return {
    name,
    send,
    async ensure() {
      const response = await send("PUT", "");
      if (!response.ok && response.status !== 409) {
        throw new Error(`the storage answered ${response.status}: ${await response.text()}`);
      }
    },
    async has(key) {
      const response = await send("HEAD", key);
      if (response.status !== 200 && response.status !== 404) {
        throw new Error(`the bucket answered ${response.status} to HEAD ${key}`);
      }
      return response.status === 200;
    },
    async list(prefix) {
      const response = await send("GET", "", {
        query: { "list-type": "2", "encoding-type": "url", prefix },
      });
      const text = await response.text();
      if (!response.ok || text.includes("<IsTruncated>true")) {
        throw new Error(`the bucket could not list ${prefix}: ${response.status} ${text}`);
      }
      return [...text.matchAll(/<Key>([^<]*)<\/Key>/g)].map(([, key]) =>
        decodeURIComponent(key.replaceAll("+", " ")),
      );
    },
    async remove(key) {
      const response = await send("DELETE", key);
      if (!response.ok) {
        throw new Error(`the bucket answered ${response.status} to DELETE ${key}`);
      }
    },
    async holdsVideo(key) {
      const response = await send("GET", key, { headers: { range: "bytes=0-11" } });
      const start = Buffer.from(await response.arrayBuffer());
      return response.ok && start.toString("latin1", 4, 8) === "ftyp";
    },
    async put(key, body, contentType) {
      const response = await send("PUT", key, { body, headers: { "content-type": contentType } });
      if (!response.ok) {
        throw new Error(
          `the bucket answered ${response.status} to PUT ${key}: ${await response.text()}`,
        );
      }
    },
  };
}

function contentTypeOf(name) {
  return CONTENT_TYPES[name.split(".").pop()] ?? "application/octet-stream";
}

async function bodyOf(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function send(res, status, body, headers = {}) {
  if (body === undefined || body === null) {
    res.writeHead(status, headers).end();
    return;
  }
  if (Buffer.isBuffer(body) || typeof body === "string") {
    res.writeHead(status, { "content-length": Buffer.byteLength(body), ...headers }).end(body);
    return;
  }
  const text = JSON.stringify(body);
  res
    .writeHead(status, {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(text),
      ...headers,
    })
    .end(text);
}

function allowBrowser(req, res, { origin = "*", methods, headers, expose }) {
  const from = req.headers.origin;
  res.setHeader("Connection", "close");
  if (!from || (origin !== "*" && origin.replace(/\/+$/, "") !== from)) {
    return;
  }
  res.setHeader("Access-Control-Allow-Origin", origin === "*" ? "*" : from);
  res.setHeader("Access-Control-Expose-Headers", expose.join(", "));
  if (req.method === "OPTIONS" && req.headers["access-control-request-method"]) {
    res.setHeader("Access-Control-Allow-Methods", methods.join(", "));
    res.setHeader("Access-Control-Allow-Headers", headers.join(", "));
    res.setHeader("Access-Control-Max-Age", "600");
  }
}

function tusMetadata(header, refuse) {
  const metadata = {};
  for (const pair of (header ?? "").split(",").filter(Boolean)) {
    const [name, value, ...rest] = pair.trim().split(" ");
    if (!name || rest.length > 0 || (value && !/^[A-Za-z0-9+/]+={0,2}$/.test(value))) {
      throw refuse(`Upload-Metadata holds an invalid pair: ${pair}`);
    }
    metadata[name] = value ? Buffer.from(value, "base64").toString("utf8") : "";
  }
  return metadata;
}

function requireTus(req) {
  if (req.headers["tus-resumable"] !== "1.0.0") {
    throw new Refusal(412, "Tus-Resumable must be 1.0.0", { "Tus-Version": "1.0.0" });
  }
}

const FAULTS = ["none", "half", "drop", "refuse"];

function wholeGranules(bytes) {
  return bytes.subarray(0, Math.floor(bytes.length / 2 / GRANULE) * GRANULE);
}

function signedToken(jwt, { publicKey, kid }, refuse) {
  const [head, payload, signature, ...rest] = jwt.split(".");
  const read = (part) => parseJson(Buffer.from(part ?? "", "base64url").toString("utf8"));
  const header = read(head);
  const claims = read(payload);
  if (!header || !claims || !signature || rest.length > 0) {
    throw refuse("the token is not a JWT");
  }
  if (header.alg !== "RS256") {
    throw refuse(`the token's alg is ${header.alg}`);
  }
  if (header.kid !== kid) {
    throw refuse(`the token's kid is ${header.kid}, which is no signing key`);
  }
  const signed = Buffer.from(`${head}.${payload}`);
  if (!verify("RSA-SHA256", signed, publicKey, Buffer.from(signature, "base64url"))) {
    throw refuse("the token's signature does not verify");
  }
  notExpired(claims.exp, refuse);
  return claims;
}

function notExpired(exp, refuse) {
  if (!Number.isInteger(exp) || exp <= unixNow()) {
    throw refuse(`the link's expiry is ${exp}, which is not in the future`);
  }
}

function refusePlayback(message) {
  return new Refusal(403, { error: message });
}

async function tusUpload(req, res, received, { checkChunk, onComplete }) {
  requireTus(req);
  res.setHeader("Tus-Resumable", "1.0.0");
  if (req.method === "HEAD") {
    send(res, 200, null, {
      "Upload-Offset": String(received.count),
      "Upload-Length": String(received.size),
      "Cache-Control": "no-store",
    });
    return;
  }
  if (req.method !== "PATCH") {
    throw new Refusal(405, "Method not allowed");
  }
  if (req.headers["content-type"] !== "application/offset+octet-stream") {
    throw new Refusal(415, "Content-Type must be application/offset+octet-stream");
  }
  if (req.headers["upload-offset"] !== String(received.count)) {
    throw new Refusal(409, `Upload-Offset must be ${received.count}`);
  }
  const length = Number(req.headers["content-length"]);
  if (received.count + length > received.size) {
    throw new Refusal(413, "The upload is longer than its Upload-Length");
  }
  checkChunk?.(length);
  const fault = received.faults.shift() ?? "none";
  if (fault !== "none") {
    const bytes = await bodyOf(req);
    if (fault === "refuse") {
      throw new Refusal(503, "The service is unavailable");
    }
    if (fault === "half") {
      received.append(wholeGranules(bytes));
    }
    return void res.destroy();
  }
  for await (const bytes of req) {
    received.append(bytes);
  }
  if (received.complete) {
    onComplete();
  }
  send(res, 204, null, { "Upload-Offset": String(received.count) });
}

function assertState(video, wanted, action) {
  if (!wanted.includes(video.state)) {
    throw new Refusal(409, {
      error: `cannot ${action} a video that is ${video.state} (expected ${wanted.join(" or ")})`,
    });
  }
}

class Cloudflare {
  constructor({ privateKey, publicKey }) {
    this.config = ACCOUNT.cloudflare;
    this.signingKey = privateKey;
    this.publicKey = publicKey;
    this.videos = new Map();
    this.uploads = new Map();
    this.deleted = new Map();
  }

  env(origin) {
    return {
      CLOUDFLARE_STREAM_ACCOUNT_ID: this.config.accountId,
      CLOUDFLARE_STREAM_API_TOKEN: this.config.apiToken,
      CLOUDFLARE_STREAM_CUSTOMER_CODE: this.config.customerCode,
      CLOUDFLARE_STREAM_SIGNING_KEY_ID: this.config.signingKeyId,
      CLOUDFLARE_STREAM_SIGNING_KEY: this.signingKey,
      CLOUDFLARE_STREAM_WEBHOOK_SECRET: this.config.webhookSecret,
      CLOUDFLARE_STREAM_API_URL: `${origin}/cloudflare`,
    };
  }

  refuse(status, code, message) {
    return new Refusal(status, {
      result: null,
      success: false,
      errors: [{ code, message }],
      messages: [],
    });
  }

  async handle(req, res, { path, query, entry, origin }) {
    const upload = /^\/tus\/([^/]+)$/.exec(path);
    if (upload) {
      return this.upload(req, res, upload[1], entry);
    }
    if (req.headers.authorization !== `Bearer ${this.config.apiToken}`) {
      throw this.refuse(401, 10000, "Authentication error");
    }
    const [, account, uid] = /^\/accounts\/([^/]+)\/stream(?:\/([^/]+))?$/.exec(path) ?? [];
    if (account !== this.config.accountId) {
      throw this.refuse(404, 7003, "No route for the URI");
    }
    if (!uid && req.method === "POST") {
      return this.create(req, res, { query, entry, origin });
    }
    if (uid === "keys" && req.method === "GET") {
      const keys = [{ id: this.config.signingKeyId, key_id: this.config.signingKeyId }];
      return send(res, 200, { result: keys, success: true, errors: [], messages: [] });
    }
    entry.key = uid;
    const video = this.videos.get(uid);
    if (!video) {
      throw this.refuse(404, 10003, "Not Found");
    }
    entry.tag = video.name;
    if (req.method === "GET") {
      return send(res, 200, {
        result: this.details(video),
        success: true,
        errors: [],
        messages: [],
      });
    }
    if (req.method === "DELETE") {
      this.videos.delete(uid);
      this.uploads.delete(video.uploadId);
      this.deleted.set(uid, video);
      return send(res, 200, null);
    }
    throw this.refuse(405, 10405, "Method not allowed");
  }

  create(req, res, { query, entry, origin }) {
    const refuse = (message) => this.refuse(400, 10005, message);
    if (query.get("direct_user") !== "true") {
      throw refuse("the fake takes only direct creator uploads: send direct_user=true");
    }
    requireTus(req);
    const size = Number(req.headers["upload-length"]);
    if (!Number.isSafeInteger(size) || size <= 0) {
      throw refuse("Upload-Length must be the size of the file in bytes");
    }
    const creator = req.headers["upload-creator"] ?? null;
    if (creator !== null && creator.length > 64) {
      throw refuse("Upload-Creator is longer than 64 characters");
    }
    const metadata = tusMetadata(req.headers["upload-metadata"], refuse);
    const maxDuration = Number(metadata.maxDurationSeconds);
    if (!Number.isInteger(maxDuration) || maxDuration < 1 || maxDuration > 36000) {
      throw refuse("maxDurationSeconds must be an integer from 1 to 36000");
    }
    const { expiry } = metadata;
    const rfc3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
    if (expiry !== undefined && (!rfc3339.test(expiry) || Date.parse(expiry) <= Date.now())) {
      throw refuse("expiry must be an RFC 3339 date and time in the future");
    }
    const now = new Date();
    const video = {
      uid: hex(32),
      uploadId: hex(64),
      state: "awaiting",
      received: new Received(size),
      creator,
      name: metadata.name ?? null,
      requireSignedURLs: "requiresignedurls" in metadata,
      maxDuration,
      expiry: new Date(expiry ? Date.parse(expiry) : now.getTime() + 30 * 60_000),
      created: now,
      modified: now,
      percent: 0,
      duration: -1,
    };
    this.videos.set(video.uid, video);
    this.uploads.set(video.uploadId, video);
    entry.key = video.uid;
    entry.tag = video.name;
    send(res, 201, null, {
      Location: `${origin}/cloudflare/tus/${video.uploadId}?tusv2=true`,
      "stream-media-id": video.uid,
      "Tus-Resumable": "1.0.0",
    });
  }

  async upload(req, res, uploadId, entry) {
    allowBrowser(req, res, {
      methods: ["HEAD", "PATCH", "OPTIONS"],
      headers: ["authorization", ...TUS_REQUEST_HEADERS],
      expose: [...TUS_RESPONSE_HEADERS, "stream-media-id"],
    });
    if (req.method === "OPTIONS") {
      return send(res, 204, null, { "Tus-Resumable": "1.0.0", "Tus-Version": "1.0.0" });
    }
    const video = this.uploads.get(uploadId);
    if (!video) {
      throw new Refusal(404, "The upload does not exist");
    }
    entry.key = video.uid;
    entry.tag = video.name;
    if (video.expiry.getTime() <= Date.now()) {
      throw new Refusal(410, "The upload link has expired");
    }
    const { received } = video;
    await tusUpload(req, res, received, {
      checkChunk: (length) => {
        const last = received.count + length === received.size;
        if (length > 200 * MIB) {
          throw new Refusal(413, "A chunk is at most 209715200 bytes");
        }
        if (!last && length < 5 * MIB) {
          throw new Refusal(400, "A chunk is at least 5242880 bytes");
        }
        if (!last && length % GRANULE !== 0) {
          throw new Refusal(400, "A chunk is a multiple of 262144 bytes");
        }
        if (!last && video.chunk && video.chunk !== length) {
          throw new Refusal(400, "Every chunk of an upload has the same size");
        }
        video.chunk ??= length;
      },
      onComplete: () => this.arrived(video),
    });
  }

  arrived(video) {
    video.state = "processing";
    video.modified = new Date();
    this.onProcessing?.(video.uid);
  }

  details(video) {
    const state = {
      awaiting: "pendingupload",
      processing: video.percent > 0 ? "inprogress" : "queued",
      ready: "ready",
      failed: "error",
    }[video.state];
    const host = `https://customer-${this.config.customerCode}.cloudflarestream.com/${video.uid}`;
    return {
      uid: video.uid,
      creator: video.creator,
      thumbnail: `${host}/thumbnails/thumbnail.jpg`,
      thumbnailTimestampPct: 0,
      readyToStream: video.state === "ready",
      readyToStreamAt: video.state === "ready" ? video.modified.toISOString() : null,
      status: {
        state,
        ...(video.state === "awaiting" ? {} : { pctComplete: video.percent.toFixed(6) }),
        errorReasonCode: video.failure?.code ?? "",
        errorReasonText: video.failure?.reason ?? "",
      },
      meta: video.name === null ? {} : { name: video.name },
      created: video.created.toISOString(),
      modified: video.modified.toISOString(),
      scheduledDeletion: null,
      size: video.state === "awaiting" ? 0 : video.received.size,
      preview: `${host}/watch`,
      allowedOrigins: [],
      requireSignedURLs: video.requireSignedURLs,
      uploaded: video.state === "awaiting" ? null : video.modified.toISOString(),
      uploadExpiry: video.expiry.toISOString(),
      maxSizeBytes: null,
      maxDurationSeconds: video.maxDuration,
      duration: video.duration,
      input: video.state === "ready" ? { width: 1920, height: 1080 } : { width: -1, height: -1 },
      playback: { hls: `${host}/manifest/video.m3u8`, dash: `${host}/manifest/video.mpd` },
      watermark: null,
    };
  }

  find(key) {
    return this.videos.get(key);
  }

  progress(video, percent) {
    video.percent = percent;
  }

  finish(video, durationSeconds) {
    if (durationSeconds > video.maxDuration) {
      this.fail(
        video,
        "The video is longer than the upload allows",
        "ERR_DURATION_EXCEED_CONSTRAINT",
      );
      return;
    }
    Object.assign(video, {
      state: "ready",
      percent: 100,
      duration: durationSeconds,
      modified: new Date(),
    });
  }

  fail(video, reason, code = "ERR_NON_VIDEO") {
    Object.assign(video, { state: "failed", failure: { reason, code }, modified: new Date() });
  }

  playback(video, { host, pathname }) {
    const [, jwt] = /^\/([^/]+)\/manifest\/video\.m3u8$/.exec(pathname) ?? [];
    if (host !== `customer-${this.config.customerCode}.cloudflarestream.com` || !jwt) {
      throw refusePlayback("the link is not a Cloudflare Stream manifest");
    }
    const key = { publicKey: this.publicKey, kid: this.config.signingKeyId };
    const { sub, kid, exp } = signedToken(jwt, key, refusePlayback);
    if (sub !== video.uid || kid !== key.kid) {
      throw refusePlayback(`the token is for the video ${sub} and the key ${kid}`);
    }
    if (exp > unixNow() + 86400) {
      throw refusePlayback("a token lasts at most 24 hours");
    }
    return exp;
  }

  notification(key, { secret = this.config.webhookSecret, time = unixNow() }) {
    const video = this.videos.get(key);
    if (video?.state !== "ready" && video?.state !== "failed") {
      throw new Refusal(409, { error: "Cloudflare Stream notifies only for ready and error" });
    }
    const body = JSON.stringify(this.details(video));
    const signature = hmac(secret, `${time}.${body}`).digest("hex");
    return { body, headers: { "webhook-signature": `time=${time},sig1=${signature}` } };
  }
}

class Mux {
  constructor({ privateKey, publicKey }) {
    this.config = ACCOUNT.mux;
    this.signingKey = privateKey;
    this.publicKey = publicKey;
    this.uploads = new Map();
    this.assets = new Map();
    this.links = new Map();
    this.deleted = new Map();
  }

  env(origin) {
    return {
      MUX_TOKEN_ID: this.config.tokenId,
      MUX_TOKEN_SECRET: this.config.tokenSecret,
      MUX_SIGNING_KEY_ID: this.config.signingKeyId,
      MUX_SIGNING_KEY: this.signingKey,
      MUX_WEBHOOK_SECRET: this.config.webhookSecret,
      MUX_API_URL: `${origin}/mux`,
    };
  }

  refuse(status, type, message) {
    return new Refusal(status, { error: { type, messages: [message] } });
  }

  async handle(req, res, { path, entry, origin }) {
    const link = /^\/upload\/([^/]+)$/.exec(path);
    if (link) {
      return this.upload(req, res, link[1], entry);
    }
    const basic = Buffer.from(`${this.config.tokenId}:${this.config.tokenSecret}`);
    if (req.headers.authorization !== `Basic ${basic.toString("base64")}`) {
      throw this.refuse(401, "unauthorized", "Unauthorized request");
    }
    if (path === "/video/v1/uploads" && req.method === "POST") {
      return this.create(res, { entry, origin });
    }
    if (path === "/video/v1/assets" && req.method === "GET") {
      return send(res, 200, { data: [...this.assets.values()].slice(0, 1).map((asset) => this.assetData(asset)) });
    }
    const [, signingKey] = /^\/system\/v1\/signing-keys\/([^/]+)$/.exec(path) ?? [];
    if (signingKey && req.method === "GET") {
      if (signingKey !== this.config.signingKeyId) {
        throw this.refuse(404, "not_found", "The requested resource either doesn't exist or you don't have access to it.");
      }
      return send(res, 200, { data: { id: signingKey, created_at: "1700000000" } });
    }
    const [, kind, id, cancel] =
      /^\/video\/v1\/(uploads|assets)\/([^/]+)(\/cancel)?$/.exec(path) ?? [];
    const found = kind === "uploads" ? this.uploads.get(id) : this.assets.get(id);
    if (!found) {
      throw this.refuse(
        404,
        "not_found",
        "The requested resource either doesn't exist or you don't have access to it.",
      );
    }
    entry.key = kind === "uploads" ? `upload:${id}` : this.assetKey(found);
    entry.tag = this.tag(found);
    if (kind === "uploads" && cancel && req.method === "PUT") {
      if (this.uploadStatus(found) !== "waiting") {
        throw this.refuse(403, "forbidden", "The upload can no longer be cancelled");
      }
      found.state = "cancelled";
      return send(res, 200, { data: this.uploadData(found) });
    }
    if (req.method === "GET" && !cancel) {
      const data = kind === "uploads" ? this.uploadData(found) : this.assetData(found);
      return send(res, 200, { data });
    }
    if (kind === "assets" && req.method === "DELETE") {
      this.assets.delete(id);
      this.deleted.set(id, found);
      return send(res, 204, null);
    }
    throw this.refuse(405, "method_not_allowed", "Method not allowed");
  }

  create(res, { entry, origin }) {
    const refuse = (message) => this.refuse(400, "invalid_parameters", message);
    const body = entry.body;
    if (!body) {
      throw refuse("The body is not a JSON object");
    }
    const { cors_origin: corsOrigin, timeout = 3600, new_asset_settings: settings = {} } = body;
    if (typeof corsOrigin !== "string" || corsOrigin === "") {
      throw refuse("cors_origin is required");
    }
    if (!Number.isInteger(timeout) || timeout < 60 || timeout > 604800) {
      throw refuse("timeout must be from 60 to 604800");
    }
    if ((settings.passthrough ?? "").length > 255) {
      throw refuse("passthrough is longer than 255 characters");
    }
    for (const name of ["creator_id", "external_id"]) {
      if ([...(settings.meta?.[name] ?? "")].length > 128) {
        throw refuse(`meta.${name} is longer than 128 characters`);
      }
    }
    const policies = [settings.playback_policies ?? []].flat();
    if (policies.some((policy) => policy !== "public" && policy !== "signed")) {
      throw refuse("playback_policies takes public and signed");
    }
    const upload = {
      id: token(46),
      link: token(46),
      state: "waiting",
      corsOrigin,
      timeout,
      settings,
      policies,
      created: unixNow(),
      received: new Received(null),
      total: null,
      held: false,
      hidesRange: false,
    };
    upload.url = `${origin}/mux/upload/${upload.link}?Expires=${upload.created + timeout}&upload_id=${token(120)}`;
    this.uploads.set(upload.id, upload);
    this.links.set(upload.link, upload);
    entry.key = `upload:${upload.id}`;
    entry.tag = this.tag(upload);
    send(res, 201, { data: this.uploadData(upload) });
  }

  async upload(req, res, link, entry) {
    const upload = this.links.get(link);
    allowBrowser(req, res, {
      origin: upload?.corsOrigin,
      methods: ["PUT", "OPTIONS"],
      headers: ["content-type", "content-range"],
      expose: ["Content-Length", "Content-Type", "Date", ...(upload?.hidesRange ? [] : ["Range"])],
    });
    if (req.method === "OPTIONS") {
      return send(res, 200, null);
    }
    if (!upload) {
      throw new Refusal(404, "The upload does not exist");
    }
    entry.key = `upload:${upload.id}`;
    entry.tag = this.tag(upload);
    const status = this.uploadStatus(upload);
    if (status !== "waiting" && status !== "asset_created") {
      throw new Refusal(410, `The upload is ${status}`);
    }
    if (req.method !== "PUT") {
      throw new Refusal(405, "Method not allowed");
    }
    const { received } = upload;
    const range = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+|\*)$/.exec(req.headers["content-range"] ?? "");
    if (!range) {
      throw new Refusal(400, "Content-Range is missing or cannot be read");
    }
    const [, first, last, total] = range;
    const declared = total === "*" ? null : Number(total);
    if (declared !== null && upload.total !== null && declared !== upload.total) {
      throw new Refusal(400, `The upload has ${upload.total} bytes, not ${declared}`);
    }
    const reached = () => (received.count > 0 ? { Range: `bytes=0-${received.count - 1}` } : {});
    if (first === undefined) {
      return received.complete ? send(res, 200, null) : send(res, 308, null, reached());
    }
    const length = Number(last) - Number(first) + 1;
    if (length < 1 || (declared !== null && Number(last) >= declared)) {
      throw new Refusal(400, `The upload has ${declared} bytes, and the chunk ends at ${last}`);
    }
    const ends = Number(last) + 1 === declared;
    if (!ends && length % GRANULE !== 0) {
      throw new Refusal(400, "Every chunk but the last is a multiple of 262144 bytes");
    }
    if (Number(first) > received.count) {
      throw new Refusal(
        503,
        `The upload offset is ${first}, and the upload holds ${received.count} bytes`,
      );
    }
    const bytes = await bodyOf(req);
    if (bytes.length !== length) {
      throw new Refusal(
        400,
        `Content-Range names ${length} bytes and the body has ${bytes.length}`,
      );
    }
    upload.total ??= declared;
    const wasComplete = received.complete;
    const fresh = bytes.subarray(received.count - Number(first));
    const fault = received.faults.shift() ?? "none";
    if (fault === "refuse") {
      throw new Refusal(503, "The service is unavailable");
    }
    if (fault === "drop") {
      return void res.destroy();
    }
    if (fault === "half") {
      received.append(wholeGranules(fresh));
      return send(res, 308, null, reached());
    }
    received.append(fresh);
    if (received.count !== upload.total) {
      return send(res, 308, null, reached());
    }
    received.size = received.count;
    if (!upload.held && !wasComplete) {
      this.arrived(upload);
    }
    return send(res, 200, null);
  }

  arrived(upload) {
    const asset = {
      id: token(46),
      uploadId: upload.id,
      state: "processing",
      settings: upload.settings,
      received: upload.received,
      created: unixNow(),
      playbackIds: upload.policies.map((policy) => ({ id: token(46), policy })),
    };
    upload.state = "asset_created";
    upload.assetId = asset.id;
    this.assets.set(asset.id, asset);
    this.onProcessing?.(this.assetKey(asset));
  }

  uploadStatus(upload) {
    const ranOut = upload.state === "waiting" && unixNow() > upload.created + upload.timeout;
    return ranOut ? "timed_out" : upload.state;
  }

  uploadData(upload) {
    return {
      id: upload.id,
      timeout: upload.timeout,
      status: this.uploadStatus(upload),
      new_asset_settings: upload.settings,
      cors_origin: upload.corsOrigin,
      url: upload.url,
      ...(upload.assetId ? { asset_id: upload.assetId } : {}),
    };
  }

  assetData(asset) {
    const { passthrough, meta } = asset.settings;
    return {
      id: asset.id,
      upload_id: asset.uploadId,
      status: { processing: "preparing", ready: "ready", failed: "errored" }[asset.state],
      created_at: String(asset.created),
      ingest_type: "on_demand_direct_upload",
      encoding_tier: "smart",
      video_quality: "plus",
      max_resolution_tier: "1080p",
      master_access: "none",
      mp4_support: "none",
      playback_ids: asset.playbackIds,
      ...(passthrough === undefined ? {} : { passthrough }),
      ...(meta === undefined ? {} : { meta }),
      ...(asset.state === "ready"
        ? {
            duration: asset.duration,
            aspect_ratio: "16:9",
            resolution_tier: "1080p",
            max_stored_frame_rate: 30,
          }
        : {}),
      ...(asset.failure
        ? { errors: { type: asset.failure.code, messages: [asset.failure.reason] } }
        : {}),
    };
  }

  tag({ settings }) {
    return settings.passthrough?.replace(":", "/") ?? null;
  }

  assetKey(asset) {
    return `asset:${asset.id}:${asset.playbackIds[0]?.id ?? ""}`;
  }

  find(key) {
    const [kind, id] = key.split(":");
    if (kind === "asset") {
      return this.assets.get(id);
    }
    const upload = this.uploads.get(id);
    return upload && (this.assets.get(upload.assetId) ?? this.pending(upload));
  }

  pending(upload) {
    return { state: upload.assetId ? "deleted" : "awaiting", received: upload.received, upload };
  }

  receive({ upload }) {
    upload.received.mark();
    this.arrived(upload);
  }

  hold({ upload }) {
    upload.held = true;
  }

  hideRange({ upload }) {
    upload.hidesRange = true;
  }

  release({ upload }) {
    upload.held = false;
    if (upload.received.complete) {
      this.arrived(upload);
    }
  }

  progress() {
    throw new Refusal(409, { error: "Mux reports no encoding percent" });
  }

  finish(asset, durationSeconds) {
    Object.assign(asset, { state: "ready", duration: durationSeconds });
  }

  fail(asset, reason, code = "invalid_input") {
    Object.assign(asset, { state: "failed", failure: { reason, code } });
  }

  playback({ playbackIds }, { host, pathname, searchParams }) {
    const [, playbackId] = /^\/(\w+)\.m3u8$/.exec(pathname) ?? [];
    if (host !== "stream.mux.com" || !playbackIds.some(({ id }) => id === playbackId)) {
      throw refusePlayback("the link is not a playback id of this Mux asset");
    }
    const key = { publicKey: this.publicKey, kid: this.config.signingKeyId };
    const { sub, aud, exp } = signedToken(searchParams.get("token") ?? "", key, refusePlayback);
    if (sub !== playbackId || aud !== "v") {
      throw refusePlayback(`the token is for the playback id ${sub} and the audience ${aud}`);
    }
    return exp;
  }

  notification(key, { secret = this.config.webhookSecret, time = unixNow() }) {
    const [kind, id] = key.split(":");
    const upload = kind === "upload" ? this.uploads.get(id) : null;
    const assetId = upload ? upload.assetId : id;
    const asset = this.assets.get(assetId);
    const gone = this.deleted.get(assetId);
    const [type, object, data] =
      asset?.state === "ready"
        ? ["video.asset.ready", "asset", this.assetData(asset)]
        : asset?.state === "failed"
          ? ["video.asset.errored", "asset", this.assetData(asset)]
          : gone
            ? ["video.asset.deleted", "asset", this.assetData(gone)]
            : upload?.state === "cancelled"
              ? ["video.upload.cancelled", "upload", this.uploadData(upload)]
              : upload?.assetId
                ? ["video.upload.asset_created", "upload", this.uploadData(upload)]
                : [];
    if (!type) {
      throw new Refusal(409, { error: "Mux has no event for this video yet" });
    }
    const body = JSON.stringify({
      type,
      object: { type: object, id: data.id },
      id: randomUUID(),
      environment: { name: "Production", id: "j0863n" },
      data,
      created_at: new Date().toISOString(),
      request_id: null,
      attempts: [],
      accessor_source: null,
      accessor: null,
    });
    const signature = hmac(secret, `${time}.${body}`).digest("hex");
    return { body, headers: { "mux-signature": `t=${time},v1=${signature}` } };
  }
}

class Bunny {
  constructor() {
    this.config = ACCOUNT.bunny;
    this.videos = new Map();
    this.collections = new Map();
    this.uploads = new Map();
    this.deleted = new Map();
  }

  env(origin) {
    return {
      BUNNY_STREAM_LIBRARY_ID: this.config.libraryId,
      BUNNY_STREAM_API_KEY: this.config.apiKey,
      BUNNY_STREAM_CDN_HOSTNAME: this.config.cdnHostname,
      BUNNY_STREAM_TOKEN_KEY: this.config.tokenKey,
      BUNNY_STREAM_WEBHOOK_KEY: this.config.webhookKey,
      BUNNY_STREAM_API_URL: `${origin}/bunny`,
      BUNNY_STREAM_CDN_URL: `${origin}/bunny-cdn`,
    };
  }

  refuse(status, message) {
    return new Refusal(status, { success: false, message, statusCode: status });
  }

  async handle(req, res, { path, query, entry, origin }) {
    const upload = /^\/tusupload(?:\/([^/]+))?$/.exec(path);
    if (upload) {
      return this.upload(req, res, upload[1], { entry, origin });
    }
    if (req.headers.accesskey !== this.config.apiKey) {
      throw this.refuse(401, "Authentication has been denied for this request.");
    }
    const [, library, kind, guid] =
      /^\/library\/([^/]+)\/(videos|collections)(?:\/([^/]+))?$/.exec(path) ?? [];
    if (library !== this.config.libraryId) {
      throw this.refuse(404, "The requested video library was not found");
    }
    if (!guid && req.method === "GET") {
      return send(res, 200, this.page(kind, query));
    }
    if (!guid && req.method === "POST") {
      const created =
        kind === "videos" ? this.createVideo(entry) : this.createCollection(entry.body);
      return send(res, 200, created);
    }
    const video = kind === "videos" ? this.videos.get(guid) : undefined;
    entry.key = guid;
    if (!video) {
      throw this.refuse(404, "The requested video was not found");
    }
    entry.tag = video.title;
    if (req.method === "GET") {
      return send(res, 200, this.details(video));
    }
    if (req.method === "DELETE") {
      this.videos.delete(guid);
      this.uploads.delete(video.uploadId);
      this.deleted.set(guid, video);
      return send(res, 200, { success: true, message: "OK", statusCode: 200 });
    }
    throw this.refuse(405, "Method not allowed");
  }

  page(kind, query) {
    const search = (query.get("search") ?? "").toLowerCase();
    const collection = query.get("collection") ?? "";
    const page = Math.max(1, Number(query.get("page") ?? 1));
    const itemsPerPage = Math.min(1000, Math.max(10, Number(query.get("itemsPerPage") ?? 100)));
    const all =
      kind === "videos"
        ? [...this.videos.values()]
            .filter(({ title }) => title.toLowerCase().includes(search))
            .filter(({ collectionId }) => !collection || collectionId === collection)
            .map((video) => this.details(video))
        : [...this.collections.values()]
            .filter(({ name }) => name.toLowerCase().includes(search))
            .map((stored) => this.collection(stored));
    all.reverse();
    const from = (page - 1) * itemsPerPage;
    return {
      totalItems: all.length,
      currentPage: page,
      itemsPerPage,
      items: all.slice(from, from + itemsPerPage),
    };
  }

  createCollection(body) {
    const name = body?.name;
    if (typeof name !== "string" || name === "" || name.length > 255) {
      throw this.refuse(400, "The collection name is missing or longer than 255 characters");
    }
    const stored = { guid: randomUUID(), name };
    this.collections.set(stored.guid, stored);
    return this.collection(stored);
  }

  collection({ guid, name }) {
    const videos = [...this.videos.values()].filter(({ collectionId }) => collectionId === guid);
    return {
      videoLibraryId: Number(this.config.libraryId),
      guid,
      name,
      videoCount: videos.length,
      liveStreamCount: 0,
      totalSize: videos.reduce((total, video) => total + video.storageSize, 0),
      previewVideoIds: videos.map((video) => video.guid).join(",") || null,
      previewImageUrls: [],
    };
  }

  createVideo(entry) {
    const { title, collectionId = null, thumbnailTime, ...unknown } = entry.body ?? {};
    if (typeof title !== "string" || title === "" || Object.keys(unknown).length > 0) {
      throw this.refuse(400, "The video needs a title and takes collectionId and thumbnailTime");
    }
    if (collectionId && !this.collections.has(collectionId)) {
      throw this.refuse(400, "The collection does not exist");
    }
    const video = {
      guid: randomUUID(),
      title,
      collectionId,
      thumbnailTime,
      state: "awaiting",
      created: new Date(),
      received: new Received(null),
      percent: 0,
      length: 0,
      storageSize: 0,
    };
    this.videos.set(video.guid, video);
    entry.key = video.guid;
    entry.tag = title;
    return this.details(video);
  }

  details(video) {
    const status = {
      awaiting: 0,
      processing: video.percent > 0 ? 3 : 1,
      ready: 4,
      failed: 5,
    }[video.state];
    const ready = video.state === "ready";
    return {
      videoLibraryId: Number(this.config.libraryId),
      guid: video.guid,
      title: video.title,
      description: null,
      dateUploaded: video.created.toISOString().slice(0, -1),
      views: 0,
      isPublic: false,
      length: video.length,
      status,
      framerate: ready ? 30 : 0,
      rotation: ready ? 0 : null,
      width: ready ? 1920 : 0,
      height: ready ? 1080 : 0,
      availableResolutions: ready ? "480p,720p,1080p" : null,
      outputCodecs: ready ? "x264" : "",
      thumbnailCount: ready ? 100 : 0,
      encodeProgress: video.percent,
      storageSize: video.storageSize,
      captions: [],
      hasMP4Fallback: false,
      collectionId: video.collectionId ?? "",
      thumbnailFileName: "thumbnail.jpg",
      averageWatchTime: 0,
      totalWatchTime: 0,
      category: "unknown",
      chapters: [],
      moments: [],
      metaTags: [],
      transcodingMessages: video.failure
        ? [
            {
              timeStamp: new Date().toISOString().slice(0, -1),
              level: 3,
              issueCode: 1,
              message: video.failure.reason,
              value: "",
            },
          ]
        : [],
      jitEncodingEnabled: false,
    };
  }

  async upload(req, res, uploadId, { entry, origin }) {
    allowBrowser(req, res, {
      methods: ["POST", "HEAD", "PATCH", "OPTIONS"],
      headers: [...TUS_REQUEST_HEADERS, ...BUNNY_UPLOAD_HEADERS],
      expose: TUS_RESPONSE_HEADERS,
    });
    if (req.method === "OPTIONS") {
      return send(res, 204, null, {
        "Tus-Resumable": "1.0.0",
        "Tus-Version": "1.0.0",
        "Tus-Extension": "creation",
      });
    }
    const [signature, expire, guid, library] = BUNNY_UPLOAD_HEADERS.map(
      (name) => req.headers[name],
    );
    if (library !== this.config.libraryId) {
      throw this.refuse(400, "LibraryId is missing or invalid");
    }
    const expected = createHash("sha256")
      .update(`${library}${this.config.apiKey}${expire}${guid}`)
      .digest("hex");
    if (!guid || !expire || signature !== expected) {
      throw this.refuse(401, "AuthorizationSignature does not match");
    }
    if (Number(expire) <= unixNow()) {
      throw this.refuse(400, "AuthorizationExpire is in the past");
    }
    const video = this.videos.get(guid);
    entry.key = guid;
    entry.tag = video?.title ?? null;
    if (!video || (uploadId && this.uploads.get(uploadId) !== video)) {
      throw new Refusal(404, "Not Found");
    }
    if (uploadId) {
      return tusUpload(req, res, video.received, { onComplete: () => this.arrived(video) });
    }
    if (req.method !== "POST") {
      throw new Refusal(405, "Method not allowed");
    }
    requireTus(req);
    const refuse = (message) => this.refuse(400, message);
    const size = Number(req.headers["upload-length"]);
    if (!Number.isSafeInteger(size) || size <= 0) {
      throw refuse("Upload-Length must be the size of the file in bytes");
    }
    const metadata = tusMetadata(req.headers["upload-metadata"], refuse);
    if (!metadata.filetype || !metadata.title) {
      throw refuse("Upload-Metadata needs filetype and title");
    }
    if (metadata.collection && !this.collections.has(metadata.collection)) {
      throw refuse("The collection does not exist");
    }
    entry.metadata = metadata;
    video.title = metadata.title;
    video.collectionId = metadata.collection ?? video.collectionId;
    const { faults } = video.received;
    video.received = new Received(size);
    video.received.faults = faults;
    video.uploadId = hex(32);
    this.uploads.set(video.uploadId, video);
    return send(res, 201, null, {
      Location: `${origin}/bunny/tusupload/${video.uploadId}`,
      "Tus-Resumable": "1.0.0",
    });
  }

  arrived(video) {
    video.state = "processing";
    video.storageSize = video.received.size;
    this.onProcessing?.(video.guid);
  }

  find(key) {
    return this.videos.get(key);
  }

  progress(video, percent) {
    video.percent = percent;
  }

  finish(video, durationSeconds) {
    Object.assign(video, {
      state: "ready",
      percent: 100,
      length: Math.round(durationSeconds),
      storageSize: Math.max(1, Math.round(video.received.size * 1.8)),
    });
  }

  fail(video, reason) {
    Object.assign(video, { state: "failed", failure: { reason } });
  }

  playback({ guid }, { host, pathname }) {
    const local = pathname.startsWith("/bunny-cdn/");
    const [, signature, expires, directory, file] =
      /^\/bcdn_token=HS256-([\w-]+)&expires=(\d+)&token_path=([^/&]+)(\/.+)$/.exec(
        local ? pathname.slice("/bunny-cdn".length) : pathname,
      ) ?? [];
    if ((!local && host !== this.config.cdnHostname) || file !== `/${guid}/playlist.m3u8`) {
      throw refusePlayback("the link is not the playlist of this Bunny Stream video");
    }
    const path = `/${guid}/`;
    if (decodeURIComponent(directory) !== path) {
      throw refusePlayback(`the token is for ${decodeURIComponent(directory)}`);
    }
    const expected = hmac(this.config.tokenKey, `${path}${expires}token_path=${path}`);
    if (signature !== expected.digest("base64url")) {
      throw refusePlayback("the token does not match its path and expiry");
    }
    notExpired(Number(expires), refusePlayback);
    return Number(expires);
  }

  cdn(res, pathname) {
    const [, signature, expires, directory] =
      /^\/bcdn_token=HS256-([\w-]+)&expires=(\d+)&token_path=([^/&]+)\/.+$/.exec(pathname) ?? [];
    const path = directory && decodeURIComponent(directory);
    const signed =
      path &&
      hmac(this.config.tokenKey, `${path}${expires}token_path=${path}`).digest("base64url") ===
        signature &&
      Number(expires) > unixNow();
    return signed
      ? send(res, 404, { error: "Bunny Stream has no such file" })
      : send(res, 403, { error: "the link has no valid token" });
  }

  notification(key, { secret = this.config.webhookKey }) {
    const video = this.videos.get(key);
    if (!video && !this.deleted.has(key)) {
      throw new Refusal(404, { error: "Bunny Stream never had this video" });
    }
    const status = video
      ? { awaiting: 6, processing: video.percent > 0 ? 2 : 7, ready: 3, failed: 5 }[video.state]
      : 32;
    const body = JSON.stringify({
      IsLiveStreamWebhook: false,
      VideoLibraryId: Number(this.config.libraryId),
      VideoGuid: key,
      Status: status,
      EventId: randomUUID(),
      Timestamp: new Date().toISOString(),
    });
    return {
      body,
      headers: {
        "x-bunnystream-signature-version": "v1",
        "x-bunnystream-signature-algorithm": "hmac-sha256",
        "x-bunnystream-signature": hmac(secret, body).digest("hex"),
      },
    };
  }
}

const AWS_ERRORS = {
  BadRequestException: 400,
  ForbiddenException: 403,
  NotFoundException: 404,
  ConflictException: 409,
  UnprocessableEntityException: 422,
};
const JOB_STATUSES = ["SUBMITTED", "PROGRESSING", "COMPLETE", "CANCELED", "ERROR"];
const VIDEO_START = Buffer.from("\0\0\0\x18ftypmp42\0\0\0\0mp42isom", "latin1");
const DEFAULT_SOURCE = { width: 1920, height: 1080, rotation: 0, audio: true, format: "mp4" };

const UNREADABLE_SOURCE = { audio: true };
const SEGMENT_SECONDS = 6;

const LADDER_FIELDS = {
  settings: ["timecodeConfig", "inputs", "outputGroups"],
  input: ["fileInput", "audioSelectors", "videoSelector", "timecodeSource"],
  group: ["name", "outputGroupSettings", "outputs"],
  groupSettings: ["type", "hlsGroupSettings"],
  hls: [
    "destination",
    "directoryStructure",
    "manifestDurationFormat",
    "minSegmentLength",
    "outputSelection",
    "progressiveWriteHlsManifest",
    "segmentControl",
    "segmentLength",
    "streamInfResolution",
  ],
  output: ["nameModifier", "containerSettings", "videoDescription", "audioDescriptions"],
  container: ["container", "m3u8Settings"],
  video: ["width", "height", "codecSettings"],
  videoCodec: ["codec", "h264Settings"],
  h264: ["rateControlMode", "maxBitrate", "qualityTuningLevel", "framerateControl", "gopSizeUnits"],
  audio: ["audioSourceName", "codecSettings"],
  audioCodec: ["codec", "aacSettings"],
  aac: ["bitrate", "codingMode", "sampleRate"],
};
const AAC_BITRATES = [
  6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 288,
  320, 384, 448, 512, 576, 640, 768, 896, 1024,
].map((kilobits) => kilobits * 1000);

function ladderLength({ width, height }) {
  if (!width || !height) {
    return 1;
  }
  const shorter = Math.min(width, height);
  const atLimit = (shorter * 4096) / Math.max(width, height);
  const top = 2 * Math.floor(Math.min(shorter, 1080, atLimit) / 2);
  return 1 + [720, 480].filter((side) => side < top).length;
}

function settingsProblem(settings, source) {
  const problems = [];
  const need = (met, message) => met || problems.push(message);
  const object = (kind, value, at) => {
    const found = typeof value === "object" && value !== null && !Array.isArray(value);
    need(found, `${at} is missing`);
    for (const name of Object.keys(found ? value : {})) {
      need(LADDER_FIELDS[kind].includes(name), `${at} has the unknown field ${name}`);
    }
    return found ? value : {};
  };
  const oneOf = (value, allowed, at) =>
    need(allowed.includes(value), `${at} is ${value}, expected ${allowed.join(" or ")}`);
  const whole = (value, min, at) =>
    need(Number.isInteger(value) && value >= min, `${at} is ${value}, expected at least ${min}`);

  const { inputs = [], outputGroups = [] } = object("settings", settings, "settings");
  need(inputs.length > 0, "settings.inputs is empty");
  need(outputGroups.length > 0, "settings.outputGroups is empty");
  const selectors = new Set();
  inputs.forEach((each, index) => {
    const input = object("input", each, `inputs[${index}]`);
    const { fileInput, audioSelectors = {}, videoSelector } = input;
    oneOf(videoSelector?.rotate, ["AUTO"], `inputs[${index}].videoSelector.rotate`);
    need(/^s3:\/\/[^/]+\/./.test(fileInput), `inputs[${index}].fileInput is not an S3 file`);
    Object.keys(audioSelectors).forEach((name) => selectors.add(name));
  });
  outputGroups.forEach((each, index) => {
    const at = `outputGroups[${index}]`;
    const { outputGroupSettings, outputs = [] } = object("group", each, at);
    const { type, hlsGroupSettings } = object(
      "groupSettings",
      outputGroupSettings,
      `${at} settings`,
    );
    oneOf(type, ["HLS_GROUP_SETTINGS"], `${at} type`);
    const hls = object("hls", hlsGroupSettings, `${at}.hlsGroupSettings`);
    need(/^s3:\/\/[^/]+\/./.test(hls.destination), `${at} has no S3 destination`);
    oneOf(hls.segmentLength, [SEGMENT_SECONDS], `${at} segmentLength`);
    oneOf(hls.progressiveWriteHlsManifest, ["DISABLED"], `${at} progressiveWriteHlsManifest`);
    whole(hls.minSegmentLength, 0, `${at} minSegmentLength`);
    oneOf(hls.segmentControl, ["SEGMENTED_FILES", "SINGLE_FILE"], `${at} segmentControl`);
    const renditions = ladderLength(source);
    need(
      outputs.length === renditions,
      `${at} has ${outputs.length} outputs, expected ${renditions} for the source`,
    );
    const names = outputs.map(({ nameModifier }) => nameModifier);
    need(
      names.every((name) => typeof name === "string" && name !== ""),
      `every output of ${at} needs a nameModifier`,
    );
    need(new Set(names).size === names.length, `two outputs of ${at} have one nameModifier`);
    outputs.forEach((output, position) =>
      outputProblems(output, `${at}.outputs[${position}]`, selectors, {
        need,
        object,
        oneOf,
        whole,
        source,
      }),
    );
  });
  return problems.join("; ");
}

function outputProblems(output, at, selectors, { need, object, oneOf, whole, source }) {
  const {
    containerSettings,
    videoDescription,
    audioDescriptions = [],
  } = object("output", output, at);
  const { container } = object("container", containerSettings, `${at}.containerSettings`);
  oneOf(container, ["M3U8"], `${at} container`);
  const { width, height, codecSettings } = object("video", videoDescription, `${at} video`);
  for (const side of [width, height].filter((each) => each !== undefined)) {
    need(
      Number.isInteger(side) && side >= 32 && side <= 4096,
      `an output side must be from 32 to 4096, got ${side}`,
    );
  }
  const video = object("videoCodec", codecSettings, `${at} video codecSettings`);
  oneOf(video.codec, ["H_264"], `${at} video codec`);
  const h264 = object("h264", video.h264Settings, `${at} h264Settings`);
  oneOf(h264.rateControlMode, ["QVBR"], `${at} rateControlMode`);
  whole(h264.maxBitrate, 1000, `${at} maxBitrate`);
  oneOf(
    h264.qualityTuningLevel,
    ["SINGLE_PASS", "SINGLE_PASS_HQ", "MULTI_PASS_HQ"],
    `${at} qualityTuningLevel`,
  );
  oneOf(h264.framerateControl, ["INITIALIZE_FROM_SOURCE"], `${at} framerateControl`);
  oneOf(h264.gopSizeUnits, ["AUTO"], `${at} gopSizeUnits`);
  need(
    audioDescriptions.length > 0 === source.audio,
    `${at} has ${audioDescriptions.length} audioDescriptions, and the source has ${source.audio ? "" : "no "}audio`,
  );
  audioDescriptions.forEach((each, index) => {
    const name = `${at}.audioDescriptions[${index}]`;
    const audio = object("audio", each, name);
    need(selectors.has(audio.audioSourceName), `${name} names no audio selector of the input`);
    const codec = object("audioCodec", audio.codecSettings, `${name} codecSettings`);
    oneOf(codec.codec, ["AAC"], `${name} codec`);
    const aac = object("aac", codec.aacSettings, `${name} aacSettings`);
    oneOf(aac.bitrate, AAC_BITRATES, `${name} bitrate`);
    oneOf(aac.codingMode, ["CODING_MODE_1_0", "CODING_MODE_2_0"], `${name} codingMode`);
    oneOf(aac.sampleRate, [32000, 44100, 48000], `${name} sampleRate`);
  });
}

class MediaConvert {
  constructor(bucket) {
    this.config = ACCOUNT.mediaconvert;
    this.bucket = bucket;
    this.jobs = new Map();
    this.tokens = new Map();
    this.source = DEFAULT_SOURCE;
    this.probed = new Map();
  }

  env(origin) {
    const { region, account, tokenSecret, eventsKey } = this.config;
    return {
      AWS_MEDIACONVERT_REGION: region,
      AWS_MEDIACONVERT_ROLE_ARN: `arn:aws:iam::${account}:role/headless-lms-video-mediaconvert`,
      AWS_MEDIACONVERT_CDN_URL: `${origin}/v`,
      AWS_MEDIACONVERT_TOKEN_SECRET: tokenSecret,
      AWS_MEDIACONVERT_EVENTS_KEY: eventsKey,
      AWS_MEDIACONVERT_ENDPOINT: `${origin}/mediaconvert`,
      AWS_ACCESS_KEY_ID: "test",
      AWS_SECRET_ACCESS_KEY: "test",
    };
  }

  refuse(name, message) {
    return new Refusal(AWS_ERRORS[name], { message }, { "x-amzn-ErrorType": name });
  }

  async handle(req, res, { path, query, entry }) {
    const scope = new RegExp(
      `^AWS4-HMAC-SHA256 Credential=[^/]+/\\d{8}/${this.config.region}/mediaconvert/aws4_request`,
    );
    if (!scope.test(req.headers.authorization ?? "")) {
      throw this.refuse("ForbiddenException", "The request is not signed for mediaconvert");
    }
    const [, kind, id] = /^\/2017-08-29\/([A-Za-z]+)(?:\/([^/]+))?$/.exec(path) ?? [];
    if (kind === "jobs" && !id) {
      return req.method === "POST"
        ? send(res, 201, { job: await this.createJob(entry) })
        : send(res, 200, this.listJobs(query));
    }
    if (kind === "jobs") {
      return this.oneJob(req, res, decodeURIComponent(id), entry);
    }
    if (kind === "probe" && req.method === "POST") {
      return send(res, 200, { probeResults: [await this.probe(entry.body)] });
    }
    if (kind === "jobTemplates" && id && req.method === "GET") {
      throw this.refuse("NotFoundException", "The job template does not exist");
    }
    throw this.refuse("NotFoundException", "The resource you requested does not exist.");
  }

  oneJob(req, res, id, entry) {
    const job = this.jobs.get(id);
    if (!job) {
      throw this.refuse("NotFoundException", "The job does not exist");
    }
    entry.key = this.keyOf(job);
    entry.tag = this.tag(job);
    if (req.method === "GET") {
      return send(res, 200, { job });
    }
    if (req.method !== "DELETE") {
      throw this.refuse("BadRequestException", "Method not allowed");
    }
    if (job.status !== "SUBMITTED") {
      throw this.refuse("ConflictException", `A job that is ${job.status} cannot be canceled`);
    }
    job.status = "CANCELED";
    job.timing.finishTime = unixNow();
    return send(res, 202, {});
  }

  async createJob(entry) {
    const refuse = (message) => this.refuse("BadRequestException", message);
    const {
      clientRequestToken,
      queue = "Default",
      role,
      settings,
      userMetadata = {},
    } = entry.body ?? {};
    if (clientRequestToken !== undefined && !/^[\x20-\x7e]{1,64}$/.test(clientRequestToken)) {
      throw refuse("clientRequestToken takes up to 64 ASCII characters");
    }
    if (!/^arn:aws:iam::\d{12}:role\/.+/.test(role ?? "")) {
      throw refuse("role must be the ARN of an IAM role");
    }
    const source = await this.sourceOf(settings?.inputs?.[0]?.fileInput);
    const problem = settingsProblem(settings, source);
    if (problem) {
      throw refuse(problem);
    }
    const used = this.tokens.get(clientRequestToken);
    if (used && Date.now() - used.at < 60_000) {
      const job = this.jobs.get(used.id);
      entry.key = this.keyOf(job);
      entry.tag = this.tag(job);
      return job;
    }
    const { region, account } = this.config;
    const arn = `arn:aws:mediaconvert:${region}:${account}`;
    const id = `${Date.now()}-${token(6).toLowerCase()}`;
    const now = unixNow();
    const job = {
      arn: `${arn}:jobs/${id}`,
      id,
      createdAt: now,
      queue: queue.startsWith("arn:") ? queue : `${arn}:queues/${queue}`,
      userMetadata,
      role,
      settings,
      status: "SUBMITTED",
      billingTagsSource: "JOB",
      accelerationSettings: { mode: "DISABLED" },
      accelerationStatus: "NOT_APPLICABLE",
      statusUpdateInterval: "SECONDS_60",
      priority: 0,
      retryCount: 0,
      timing: { submitTime: now },
      ...(clientRequestToken === undefined ? {} : { clientRequestToken }),
    };
    this.jobs.set(id, job);
    if (clientRequestToken !== undefined) {
      this.tokens.set(clientRequestToken, { id, at: Date.now() });
    }
    entry.key = this.keyOf(job);
    entry.tag = this.tag(job);
    this.onProcessing?.(entry.key);
    return job;
  }

  listJobs(query) {
    const refuse = (message) => this.refuse("BadRequestException", message);
    const maxResults = Number(query.get("maxResults") ?? 20);
    if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 20) {
      throw refuse("maxResults must be from 1 to 20");
    }
    const status = query.get("status");
    if (status && !JOB_STATUSES.includes(status)) {
      throw refuse(`status must be one of ${JOB_STATUSES.join(", ")}`);
    }
    const order = query.get("order") ?? "DESCENDING";
    if (order !== "ASCENDING" && order !== "DESCENDING") {
      throw refuse("order must be ASCENDING or DESCENDING");
    }
    const nextToken = query.get("nextToken");
    const from = nextToken ? Number(Buffer.from(nextToken, "base64url").toString("utf8")) : 0;
    if (!Number.isInteger(from)) {
      throw refuse("nextToken is not one this service returned");
    }
    const queue = query.get("queue");
    const found = [...this.jobs.values()].filter(
      (job) =>
        (!status || job.status === status) &&
        (!queue || job.queue === queue || job.queue.endsWith(`:queues/${queue}`)),
    );
    if (order === "DESCENDING") {
      found.reverse();
    }
    const end = from + maxResults;
    return {
      jobs: found.slice(from, end),
      ...(end < found.length ? { nextToken: Buffer.from(String(end)).toString("base64url") } : {}),
    };
  }

  async probe(body) {
    const url = body?.inputFiles?.[0]?.fileUrl ?? "";
    const key = this.keyInBucket(url);
    if (!key || !(await this.bucket.has(key))) {
      throw this.refuse("NotFoundException", `The input file ${url} does not exist`);
    }
    if (!(await this.bucket.holdsVideo(key))) {
      throw this.refuse(
        "UnprocessableEntityException",
        "The input file was recognized but appears to be malformed or corrupt.",
      );
    }
    this.probed.set(key, this.source);
    const { width, height, rotation, audio, format } = this.source;
    const rate = { numerator: 30, denominator: 1 };
    return {
      container: {
        format,
        duration: DEFAULT_DURATION,
        tracks: [
          {
            index: 1,
            codec: "AVC",
            duration: DEFAULT_DURATION,
            trackType: "video",
            videoProperties: { width, height, rotation, bitDepth: 8, frameRate: rate },
          },
          ...(audio
            ? [
                {
                  index: 2,
                  codec: "AAC",
                  duration: DEFAULT_DURATION,
                  trackType: "audio",
                  audioProperties: { channels: 2, sampleRate: 48000 },
                },
              ]
            : []),
        ],
      },
    };
  }

  async sourceOf(fileInput) {
    const key = this.keyInBucket(String(fileInput));
    if (this.probed.has(key)) {
      return this.probed.get(key);
    }
    return key && (await this.bucket.holdsVideo(key)) ? this.source : UNREADABLE_SOURCE;
  }

  keyInBucket(url) {
    const prefix = `s3://${this.bucket.name}/`;
    return url.startsWith(prefix) ? url.slice(prefix.length) : null;
  }

  tag({ userMetadata: { orgId, assetId } }) {
    return orgId && assetId ? `${orgId}/${assetId}` : null;
  }

  keyOf(job) {
    return `${this.keyInBucket(job.settings.inputs[0].fileInput)}#${job.id}`;
  }

  async find(key) {
    const [storageKey, jobId] = key.split("#");
    const job = jobId
      ? this.jobs.get(jobId)
      : [...this.jobs.values()].findLast((each) => this.keyOf(each).split("#")[0] === storageKey);
    if (job) {
      const state = { SUBMITTED: "processing", PROGRESSING: "processing", COMPLETE: "ready" };
      return { state: state[job.status] ?? "failed", job, storageKey };
    }
    return { state: (await this.bucket.has(storageKey)) ? "received" : "awaiting", storageKey };
  }

  async receive({ storageKey }, { video = true }) {
    const bytes = randomBytes(KIB);
    if (video) {
      bytes.set(VIDEO_START);
    }
    await this.bucket.put(storageKey, bytes, "video/mp4");
  }

  async report({ storageKey }) {
    const response = await this.bucket.send("GET", storageKey);
    if (response.status === 404) {
      return { bytes: 0, size: null, complete: false, sha256: null };
    }
    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      hash.update(chunk);
    }
    return { bytes, size: bytes, complete: true, sha256: hash.digest("hex") };
  }

  progress({ job }, percent) {
    Object.assign(job, {
      status: "PROGRESSING",
      currentPhase: "TRANSCODING",
      jobPercentComplete: percent,
    });
    job.timing.startTime ??= unixNow();
  }

  async finish({ job, storageKey }, durationSeconds) {
    if (!(await this.bucket.has(storageKey))) {
      throw new Refusal(409, { error: `the bucket holds no ${storageKey} for the job to read` });
    }
    if (!(await this.bucket.holdsVideo(storageKey))) {
      this.fail(
        { job },
        "Unable to open input file probe/open: [No parser found for container]]",
        "1010",
      );
      return;
    }
    const odd = job.settings.outputGroups
      .flatMap(({ outputs }) => outputs)
      .findIndex(({ videoDescription: { width = 0, height = 0 } }) => width % 2 || height % 2);
    if (odd >= 0) {
      const { width, height } = job.settings.outputGroups.flatMap(({ outputs }) => outputs)[odd]
        .videoDescription;
      this.fail(
        { job },
        `Invalid resolution [${width} x ${height}], only even values are supported. video_description [${odd + 1}].`,
        "1040",
      );
      return;
    }
    const groups = [];
    for (const { outputs, outputGroupSettings } of job.settings.outputGroups) {
      if (outputGroupSettings.type === "HLS_GROUP_SETTINGS") {
        await this.writeHls(outputGroupSettings.hlsGroupSettings.destination, outputs);
      }
      groups.push({
        outputDetails: outputs.map(({ videoDescription: { width, height } = {} }) => ({
          durationInMs: Math.round(durationSeconds * 1000),
          videoDetails: { widthInPx: width ?? 1920, heightInPx: height ?? 1080 },
        })),
      });
    }
    delete job.currentPhase;
    delete job.jobPercentComplete;
    Object.assign(job, { status: "COMPLETE", outputGroupDetails: groups });
    job.timing.finishTime = unixNow();
  }

  async writeHls(destination, outputs) {
    const target = this.keyInBucket(destination);
    if (!target) {
      throw new Refusal(409, { error: `${destination} is not in the bucket ${this.bucket.name}` });
    }
    const folder = target.slice(0, target.lastIndexOf("/") + 1);
    const base = target.slice(folder.length) || "index";
    const files = process.env.FAKE_HLS_DIR
      ? await sampleHls(process.env.FAKE_HLS_DIR, base)
      : syntheticHls(base, outputs);
    for (const [name, body] of files) {
      await this.bucket.put(`${folder}${name}`, body, contentTypeOf(name));
    }
  }

  fail({ job }, reason, code = "1010") {
    Object.assign(job, { status: "ERROR", errorCode: Number(code), errorMessage: reason });
    job.timing.finishTime = unixNow();
  }

  async notification(key, { secret = this.config.eventsKey }) {
    const { job } = await this.find(key);
    if (!job || job.status === "SUBMITTED") {
      throw new Refusal(409, { error: "MediaConvert has no event for this video yet" });
    }
    const { region, account } = this.config;
    const body = JSON.stringify({
      version: "0",
      id: randomUUID(),
      "detail-type": "MediaConvert Job State Change",
      source: "aws.mediaconvert",
      account,
      time: new Date().toISOString().replace(/\.\d{3}/, ""),
      region,
      resources: [job.arn],
      detail: {
        timestamp: Date.now(),
        accountId: account,
        queue: job.queue,
        jobId: job.id,
        status: job.status,
        userMetadata: job.userMetadata,
        ...(job.outputGroupDetails ? { outputGroupDetails: job.outputGroupDetails } : {}),
        ...(job.errorMessage ? { errorCode: job.errorCode, errorMessage: job.errorMessage } : {}),
      },
    });
    return { body, headers: { "x-video-events-key": secret } };
  }
}

async function sampleHls(directory, base) {
  const names = (await readdir(directory)).filter((name) => /\.(m3u8|ts|m4s|mp4)$/.test(name));
  if (!names.includes("index.m3u8")) {
    throw new Refusal(409, { error: `FAKE_HLS_DIR ${directory} holds no index.m3u8` });
  }
  return Promise.all(
    names
      .sort((a, b) => Number(a === "index.m3u8") - Number(b === "index.m3u8"))
      .map(async (name) => [
        name === "index.m3u8" ? `${base}.m3u8` : name,
        await readFile(join(directory, name)),
      ]),
  );
}

function syntheticHls(base, outputs) {
  const packet = Buffer.alloc(188, 0xff);
  packet.set([0x47, 0x1f, 0xff, 0x10]);
  const files = [];
  const master = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-INDEPENDENT-SEGMENTS"];
  for (const { nameModifier = "", videoDescription: { width, height } = {} } of outputs) {
    const name = `${base}${nameModifier}`;
    master.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=2800000,CODECS="avc1.640028,mp4a.40.2",RESOLUTION=${width ?? 1920}x${height ?? 1080}`,
      `${name}.m3u8`,
    );
    const rendition = [
      "#EXTM3U",
      "#EXT-X-VERSION:3",
      "#EXT-X-TARGETDURATION:6",
      "#EXT-X-MEDIA-SEQUENCE:1",
      "#EXT-X-PLAYLIST-TYPE:VOD",
      "#EXTINF:6,",
      `${name}_00001.ts`,
      "#EXT-X-ENDLIST",
      "",
    ];
    files.push([`${name}_00001.ts`, packet], [`${name}.m3u8`, rendition.join("\n")]);
  }
  files.push([`${base}.m3u8`, `${master.join("\n")}\n`]);
  return files;
}

async function loadViewerRequest(secret) {
  const source = (await readFile(VIEWER_REQUEST, "utf8"))
    .replace(/^import cf from "cloudfront";$/m, "")
    .replace(/^import crypto from "crypto";$/m, "");
  const store = {
    async get(key) {
      if (key !== "video-token-secret") {
        throw new Error("KeyNotFound");
      }
      return secret;
    },
  };
  return new Function("cf", "crypto", `"use strict";${source}\nreturn handler;`)(
    { kvs: () => store },
    nodeCrypto,
  );
}

class Cdn {
  constructor(bucket, secret) {
    this.bucket = bucket;
    this.viewerRequest = loadViewerRequest(secret);
  }

  async handle(req, res, { path, query, entry }) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      throw new Refusal(403, "The behavior allows GET and HEAD");
    }
    const handler = await this.viewerRequest;
    const values = (pairs) =>
      Object.fromEntries([...pairs].map(([name, value]) => [name, { value }]));
    const result = await handler({
      version: "1.0",
      context: {
        distributionDomainName: "d111111abcdef8.cloudfront.net",
        distributionId: "EDFDVBD6EXAMPLE",
        eventType: "viewer-request",
        requestId: randomUUID(),
      },
      viewer: { ip: req.socket.remoteAddress },
      request: {
        method: req.method,
        uri: path,
        querystring: values(query),
        headers: values(Object.entries(req.headers).filter(([name]) => name !== "cookie")),
        cookies: {},
      },
    });
    if (result.statusCode) {
      throw new Refusal(result.statusCode, result.statusDescription ?? "", {
        "x-cache": "FunctionGeneratedResponse from cloudfront",
      });
    }
    entry.key = result.uri.slice(1);
    const { range } = req.headers;
    const object = await this.bucket.send(req.method, decodeURIComponent(entry.key), {
      headers: range ? { range } : {},
    });
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD",
    };
    for (const name of [
      "accept-ranges",
      "content-length",
      "content-range",
      "content-type",
      "etag",
      "last-modified",
    ]) {
      const value = object.headers.get(name);
      if (value !== null) {
        headers[name] = value;
      }
    }
    if (req.method === "HEAD") {
      return send(res, object.status, null, headers);
    }
    return send(res, object.status, Buffer.from(await object.arrayBuffer()), headers);
  }
}

function newSigningKey() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
  });
  return { privateKey: Buffer.from(privateKey).toString("base64"), publicKey };
}

async function harnessFile(path) {
  const upload = /^packages\/(cloudflare|mux|bunny|mediaconvert)\.js$/.exec(path);
  if (upload) {
    return readFile(join(ROOT, `adapters/video-${upload[1]}/dist/client/index.js`));
  }
  if (path === "vendor/tus.js") {
    const build = await readFile(TUS_BROWSER_BUILD, "utf8");
    return `const module = { exports: {} };\nconst { exports } = module;\n${build}\nexport default module.exports;\n`;
  }
  return ["index.html", "tus-shim.js"].includes(path) ? readFile(join(HARNESS, path)) : null;
}

export async function startFake({ port = 8017 } = {}) {
  const bucket = bucketFromEnvironment();
  await bucket.ensure().catch((error) => {
    console.error(`MediaConvert has no bucket ${bucket.name}: ${error.message}`);
  });
  const providers = {
    cloudflare: new Cloudflare(newSigningKey()),
    mux: new Mux(newSigningKey()),
    bunny: new Bunny(),
    mediaconvert: new MediaConvert(bucket),
  };
  const cdn = new Cdn(bucket, ACCOUNT.mediaconvert.tokenSecret);
  const log = [];
  const autoFinish = Number(process.env.FAKE_AUTO_FINISH_SECONDS ?? 0);
  if (autoFinish > 0) {
    for (const host of Object.values(providers)) {
      host.onProcessing = (key) => {
        const finish = async () => {
          const video = await host.find(key);
          if (video?.state === "processing") {
            await host.finish(video, DEFAULT_DURATION);
          }
        };
        setTimeout(() => void finish().catch(console.error), autoFinish * 1000).unref();
      };
    }
  }

  async function find(provider, key) {
    const host = Object.hasOwn(providers, provider) ? providers[provider] : null;
    const video = typeof key === "string" ? await host?.find(key) : null;
    if (!video) {
      throw new Refusal(404, { error: `the fake holds no ${provider} video ${key}` });
    }
    return { host, video };
  }

  async function control(req, res, { path, query, origin }) {
    const [, action, ...rest] = path.split("/");
    if (req.method === "GET" && action === "requests") {
      const provider = query.get("provider");
      return send(
        res,
        200,
        log.filter((entry) => !provider || entry.provider === provider),
      );
    }
    if (req.method === "GET" && action === "env" && Object.hasOwn(providers, rest[0])) {
      return send(res, 200, providers[rest[0]].env(origin));
    }
    if (req.method === "GET" && action === "uploads" && rest.length > 1) {
      const key = rest.slice(1).map(decodeURIComponent).join("/");
      const { host, video } = await find(rest[0], key);
      return send(res, 200, video.received ? video.received.report() : await host.report(video));
    }
    if (req.method === "GET" && action === "objects") {
      return send(res, 200, await bucket.list(query.get("prefix") ?? ""));
    }
    if (req.method === "DELETE" && action === "objects") {
      const prefix = query.get("prefix") ?? "";
      if (!/^org\/[^/]+\/video\/[^/]+\/$/.test(prefix)) {
        throw new Refusal(400, { error: "prefix must be the folder of one video" });
      }
      const keys = await bucket.list(prefix);
      await Promise.all(keys.map((each) => bucket.remove(each)));
      return send(res, 200, keys);
    }
    if (req.method !== "POST") {
      throw new Refusal(404, { error: "no such control" });
    }
    const body = parseJson((await bodyOf(req)).toString("utf8"));
    if (!body) {
      throw new Refusal(400, { error: "send a JSON object" });
    }
    if (action === "probe") {
      providers.mediaconvert.source = { ...DEFAULT_SOURCE, ...body };
      return send(res, 200, providers.mediaconvert.source);
    }
    const { provider, key } = body;
    if (action === "notify") {
      if (!Object.hasOwn(providers, provider) || !key || !body.to) {
        throw new Refusal(400, { error: "send provider, key and to" });
      }
      const { forge } = body;
      if (forge !== undefined && !FORGERIES[provider].includes(forge)) {
        throw new Refusal(400, {
          error: `forge for ${provider} is one of ${FORGERIES[provider].join(", ")}`,
        });
      }
      const event = await providers[provider].notification(key, {
        ...(forge === "signature" ? { secret: "the secret of someone else" } : {}),
        ...(forge === "old" ? { time: unixNow() - DAY_SECONDS } : {}),
      });
      if (forge === "unsigned") {
        delete event.headers[SIGNATURE_HEADERS[provider]];
      }
      const answer = await fetch(body.to, {
        method: "POST",
        headers: { "content-type": "application/json", ...event.headers },
        body: forge === "body" ? `${event.body} ` : event.body,
      });
      return send(res, 200, { status: answer.status, body: await answer.text() });
    }
    const { host, video } = await find(provider, key);
    if (action === "playback") {
      assertState(video, ["ready"], action);
      if (!host.playback) {
        throw new Refusal(409, { error: `fetch the ${provider} link, the fake serves it` });
      }
      return send(res, 200, { expiresAt: host.playback(video, new URL(body.url)) });
    }
    if (action === "faults") {
      assertState(video, ["awaiting"], action);
      const { received } = video;
      if (!received || !body.chunks?.every?.((fault) => FAULTS.includes(fault))) {
        throw new Refusal(400, { error: `chunks lists, for each chunk, ${FAULTS.join(", ")}` });
      }
      received.faults = [...body.chunks];
    } else if (["hold", "release", "hideRange"].includes(action)) {
      assertState(video, ["awaiting"], action);
      if (provider !== "mux") {
        throw new Refusal(409, { error: `only Mux has the control ${action}` });
      }
      host[action](video);
    } else if (action === "receive") {
      assertState(video, ["awaiting"], action);
      if (host.receive) {
        await host.receive(video, body);
      } else {
        video.received.mark();
        host.arrived(video);
      }
    } else if (action === "progress") {
      assertState(video, ["processing"], action);
      if (!Number.isInteger(body.percent) || body.percent < 0 || body.percent > 100) {
        throw new Refusal(400, { error: "percent must be an integer from 0 to 100" });
      }
      host.progress(video, body.percent);
    } else if (action === "finish") {
      assertState(video, ["processing"], action);
      if (!(body.durationSeconds > 0)) {
        throw new Refusal(400, { error: "durationSeconds must be above 0" });
      }
      await host.finish(video, body.durationSeconds);
    } else if (action === "fail") {
      assertState(video, ["processing"], action);
      host.fail(video, body.reason ?? "The file is not a video", body.code);
    } else {
      throw new Refusal(404, { error: "no such control" });
    }
    return send(res, 200, { ok: true });
  }

  async function route(req, res) {
    const [path, search = ""] = req.url.split(/\?(.*)/s);
    const query = new URLSearchParams(search);
    const origin = `http://${req.headers.host}`;
    if (path.startsWith("/_harness/")) {
      const name = path.slice("/_harness/".length) || "index.html";
      const file = await harnessFile(name);
      if (!file) {
        throw new Refusal(404, "Not found");
      }
      return send(res, 200, file, {
        "content-type": contentTypeOf(name),
        "cache-control": "no-store",
      });
    }
    if (path.startsWith("/_fake/")) {
      return control(req, res, { path: path.slice("/_fake".length), query, origin });
    }
    if (path.startsWith("/bunny-cdn/")) {
      return providers.bunny.cdn(res, path.slice("/bunny-cdn".length));
    }
    const media = path.startsWith("/v/") || path.startsWith("/mediaconvert-cdn/");
    const [, name] = path.split("/");
    if (!media && !Object.hasOwn(providers, name)) {
      throw new Refusal(404, "Not found");
    }
    const headers = Object.fromEntries(
      Object.entries(req.headers).filter(
        ([each]) => !["authorization", "accesskey"].includes(each),
      ),
    );
    const entry = {
      at: new Date().toISOString(),
      provider: media ? "mediaconvert-cdn" : name,
      method: req.method,
      path,
      query: search,
      headers,
      body: null,
      status: null,
      key: null,
      tag: null,
    };
    log.push(entry);
    res.once("close", () => {
      entry.status = res.headersSent ? res.statusCode : null;
    });
    if (media) {
      return cdn.handle(req, res, { path: path.replace(/^\/mediaconvert-cdn/, ""), query, entry });
    }
    const takesJson = ["POST", "PUT"].includes(req.method) && !/^\/mux\/upload\//.test(path);
    if (takesJson && !path.startsWith("/bunny/tusupload")) {
      entry.body = parseJson((await bodyOf(req)).toString("utf8"));
    }
    return providers[name].handle(req, res, {
      path: path.slice(name.length + 1),
      query,
      entry,
      origin,
    });
  }

  const server = createServer((req, res) => {
    route(req, res).catch((error) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (!(error instanceof Refusal)) {
        console.error(`${req.method} ${req.url.split("?")[0]}:`, error);
      }
      const { status = 500, body = String(error), headers } = error;
      send(res, status, req.method === "HEAD" ? null : body, headers);
      req.resume();
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    origin: `http://localhost:${server.address().port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const fake = await startFake({ port: Number(process.env.FAKE_PORT ?? 8017) });
  console.log(`fake video providers on ${fake.origin}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => void fake.close().then(() => process.exit(0)));
  }
}
