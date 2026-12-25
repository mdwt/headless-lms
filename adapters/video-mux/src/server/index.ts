import { createHmac, createPrivateKey, sign, timingSafeEqual, type KeyObject } from "node:crypto";
import {
  InvalidVideoNotificationError,
  type HostedVideo,
  type VideoHost,
  type VideoHostCheck,
  type VideoNotification,
  type VideoNotificationRequest,
  type VideoPlayback,
  type VideoStatus,
  type VideoUploadInput,
  type VideoUploadPlan,
  type VideoUsage,
} from "@headless-lms/core/types";

export interface MuxConfig {
  tokenId: string;
  tokenSecret: string;
  signingKeyId: string;
  signingKey: string;
  corsOrigin?: string;
  uploadExpirySeconds?: number;
  webhookSecret?: string;
  apiBaseUrl?: string;
}

export interface MuxDeps {
  fetch?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  requestTimeoutMs?: number;
}

interface MuxUpload {
  id: string;
  status: string;
  url?: string;
  asset_id?: string;
  error?: { type?: string; message?: string };
}

interface MuxAsset {
  id: string;
  status: string;
  duration?: number;
  playback_ids?: { id: string; policy: string }[];
  errors?: { type?: string; messages?: string[] };
}

interface MuxUsageItem {
  passthrough?: string;
  delivered_seconds: number;
}

interface MuxReply<T> {
  status: number;
  body: T | null;
}

const CHUNK_SIZE = 16 * 1024 * 1024;
const USAGE_PAGE_SIZE = 100;
const TIMESTAMP_TOLERANCE_SECONDS = 300;
const REQUEST_TIMEOUT_MS = 10_000;
const USAGE_DEADLINE_MS = 10 * 60_000;
const RETRY_WAIT_MS = 1000;
const MAX_RETRY_WAIT_MS = 5000;
const CHECK_TRIES = 3;

const ASSET_EVENTS = new Set(["video.asset.ready", "video.asset.errored", "video.asset.deleted"]);

const UPLOAD_EVENTS = new Set([
  "video.upload.asset_created",
  "video.upload.errored",
  "video.upload.cancelled",
]);

const UPLOAD_FAILURES: Record<string, string> = {
  errored: "Mux could not make a video of the upload",
  cancelled: "The upload was cancelled",
  timed_out: "The upload link ran out",
};

class PassingFailure extends Error {
  constructor(
    message: string,
    readonly waitMs: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export class MuxVideoHost implements VideoHost {
  readonly id = "mux";
  readonly notification?: (request: VideoNotificationRequest) => Promise<VideoNotification | null>;

  private readonly baseUrl: string;
  private readonly authorization: string;
  private readonly signingKeyId: string;
  private readonly signingKey: KeyObject;
  private readonly corsOrigin: string;
  private readonly uploadExpirySeconds: number;
  private readonly fetch: typeof fetch;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly requestTimeoutMs: number;

  constructor(config: MuxConfig, deps: MuxDeps = {}) {
    this.baseUrl = (config.apiBaseUrl ?? "https://api.mux.com").replace(/\/+$/, "");
    this.authorization = `Basic ${Buffer.from(`${config.tokenId}:${config.tokenSecret}`).toString("base64")}`;
    this.signingKeyId = config.signingKeyId;
    this.signingKey = readSigningKey(config.signingKey);
    this.corsOrigin = config.corsOrigin ?? "*";
    this.uploadExpirySeconds = readUploadExpiry(config.uploadExpirySeconds);
    this.fetch = deps.fetch ?? fetch;
    this.now = deps.now ?? (() => new Date());
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.requestTimeoutMs = deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    const secret = config.webhookSecret;
    if (secret) {
      this.notification = async (request) => this.readNotification(secret, request);
    }
  }

  async check(): Promise<VideoHostCheck> {
    const assets = await this.probe("list one asset", "/video/v1/assets?limit=1");
    if (typeof assets === "string") {
      return { unchecked: [`Mux could not be asked whether the access token works: ${assets}`] };
    }
    if (assets.status !== 200) {
      throw new Error(
        `Mux answered ${assets.status} to a list of the assets, so the access token is wrong: ${errorText(assets.text)}`,
      );
    }
    const id = encodeURIComponent(this.signingKeyId);
    const key = await this.probe("read the signing key", `/system/v1/signing-keys/${id}`);
    if (typeof key === "string") {
      return { unchecked: [`Mux could not be asked whether the signing key exists: ${key}`] };
    }
    if (key.status === 401 || key.status === 403) {
      return {
        unchecked: [
          `Mux answered ${key.status} to a read of the signing key ${this.signingKeyId}: the access token has no System read permission, so whether the key exists was not checked`,
        ],
      };
    }
    if (key.status !== 200) {
      throw new Error(
        `Mux answered ${key.status} to a read of the signing key ${this.signingKeyId}, so every playback link would be refused. Set MUX_SIGNING_KEY_ID to the id of a signing key of the environment: ${errorText(key.text)}`,
      );
    }
    return { unchecked: [] };
  }

  private async probe(
    operation: string,
    path: string,
  ): Promise<{ status: number; text: string } | string> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const { response, text } = await this.send(operation, `${this.baseUrl}${path}`, {
          method: "GET",
          headers: { Authorization: this.authorization },
        });
        const { status } = response;
        if (status !== 429 && status < 500) {
          return { status, text };
        }
        if (attempt === CHECK_TRIES) {
          return `it answered ${status}`;
        }
      } catch (error) {
        if (attempt === CHECK_TRIES) {
          return messageOf(error);
        }
      }
      await this.sleep(RETRY_WAIT_MS);
    }
  }

  async createUpload(input: VideoUploadInput): Promise<VideoUploadPlan> {
    const upload = await this.request<{ data: MuxUpload }>(
      "create upload",
      "POST",
      "/video/v1/uploads",
      {
        cors_origin: this.corsOrigin,
        timeout: this.uploadExpirySeconds,
        new_asset_settings: {
          playback_policies: ["signed"],
          passthrough: `${input.orgId}:${input.assetId}`,
          meta: { creator_id: input.orgId, external_id: input.assetId },
        },
      },
    );
    const data = upload.body?.data;
    if (!data?.url) {
      throw new Error(`Mux created no direct upload (${upload.status})`);
    }
    return {
      key: `upload:${data.id}`,
      upload: {
        protocol: "chunked-put",
        url: data.url,
        chunkSize: CHUNK_SIZE,
        expiresInSeconds: this.uploadExpirySeconds,
      },
    };
  }

  uploaded(video: HostedVideo): Promise<VideoStatus> {
    return this.status(video);
  }

  async status(video: HostedVideo): Promise<VideoStatus> {
    const key = parseKey(video.key);
    if (key.kind === "asset") {
      return this.assetStatus(key.assetId);
    }
    const upload = await this.readUpload(key.uploadId);
    if (!upload) {
      return missing("Mux no longer has this upload");
    }
    if (upload.status === "waiting") {
      return { state: "awaiting-upload" };
    }
    if (upload.status === "asset_created") {
      if (!upload.asset_id) {
        throw new Error(`Mux upload ${upload.id} created an asset and names none`);
      }
      return this.assetStatus(upload.asset_id);
    }
    const reason = UPLOAD_FAILURES[upload.status];
    if (!reason) {
      throw new Error(`Mux upload ${upload.id} has an unknown status: ${upload.status}`);
    }
    return {
      state: "failed",
      stage: "upload",
      reason: upload.error?.message || reason,
      ...(upload.error?.type ? { code: upload.error.type } : {}),
    };
  }

  async playback(key: string, input: { expiresInSeconds: number }): Promise<VideoPlayback> {
    const parsed = parseKey(key);
    if (parsed.kind !== "asset") {
      throw new Error(`Mux video has no playback id yet: ${key}`);
    }
    const unsigned = [
      { alg: "RS256", kid: this.signingKeyId },
      {
        sub: parsed.playbackId,
        aud: "v",
        exp: Math.floor(this.now().getTime() / 1000) + input.expiresInSeconds,
      },
    ]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .join(".");
    const signature = sign("RSA-SHA256", Buffer.from(unsigned), this.signingKey);
    return {
      url: `https://stream.mux.com/${parsed.playbackId}.m3u8?token=${unsigned}.${signature.toString("base64url")}`,
      delivery: "hls",
    };
  }

  async remove(key: string): Promise<void> {
    const parsed = parseKey(key);
    try {
      await this.removeOnce(parsed);
    } catch (error) {
      if (!(error instanceof PassingFailure)) {
        throw error;
      }
      await this.sleep(error.waitMs);
      await this.removeOnce(parsed);
    }
  }

  private async removeOnce(parsed: MuxKey): Promise<void> {
    if (parsed.kind === "asset") {
      await this.deleteAsset(parsed.assetId);
      return;
    }
    const upload = await this.readUpload(parsed.uploadId);
    if (upload?.asset_id) {
      await this.deleteAsset(upload.asset_id);
      return;
    }
    if (upload?.status !== "waiting") {
      return;
    }
    const path = `/video/v1/uploads/${encodeURIComponent(upload.id)}/cancel`;
    const cancelled = await this.request("cancel upload", "PUT", path, undefined, [403, 404]);
    if (cancelled.status !== 403) {
      return;
    }
    const current = await this.readUpload(upload.id);
    if (current?.asset_id) {
      await this.deleteAsset(current.asset_id);
    } else if (current?.status === "waiting") {
      throw new Error(`Mux refused to cancel upload ${upload.id}`);
    }
  }

  async usage(input: {
    orgIds: string[];
    from: Date;
    to: Date;
  }): Promise<Record<string, VideoUsage>> {
    const delivered = new Map(input.orgIds.map((orgId) => [orgId, 0]));
    const from = Math.floor(input.from.getTime() / 1000);
    const to = Math.floor(input.to.getTime() / 1000);
    const deadline = this.now().getTime() + USAGE_DEADLINE_MS - this.requestTimeoutMs;
    for (let page = 1; ; page++) {
      if (this.now().getTime() >= deadline) {
        throw new Error(
          `Mux usage did not read every page within its deadline of ${USAGE_DEADLINE_MS / 60_000} minutes`,
        );
      }
      const { items, limit } = await this.usagePage(from, to, page).catch(
        async (error: unknown) => {
          const wait = error instanceof PassingFailure ? error.waitMs : RETRY_WAIT_MS;
          if (this.now().getTime() + wait >= deadline) {
            throw error;
          }
          await this.sleep(wait);
          return this.usagePage(from, to, page);
        },
      );
      for (const item of items) {
        const orgId = parsePassthrough(item.passthrough)?.orgId;
        const total = orgId === undefined ? undefined : delivered.get(orgId);
        if (orgId !== undefined && total !== undefined) {
          delivered.set(orgId, total + item.delivered_seconds);
        }
      }
      if (items.length === 0 || items.length < limit) {
        break;
      }
    }
    return Object.fromEntries(
      [...delivered].map(([orgId, deliveredSeconds]) => [
        orgId,
        { deliveredSeconds, storedSeconds: null, storedBytes: null },
      ]),
    );
  }

  private async usagePage(
    from: number,
    to: number,
    page: number,
  ): Promise<{ items: MuxUsageItem[]; limit: number }> {
    const query = new URLSearchParams([
      ["timeframe[]", String(from)],
      ["timeframe[]", String(to)],
      ["limit", String(USAGE_PAGE_SIZE)],
      ["page", String(page)],
    ]);
    const { status, body } = await this.request<{ data?: MuxUsageItem[]; limit?: number }>(
      "read delivery usage",
      "GET",
      `/video/v1/delivery-usage?${query}`,
    );
    if (!body?.data) {
      throw new Error(`Mux answered no delivery usage (${status})`);
    }
    return { items: body.data, limit: body.limit ?? USAGE_PAGE_SIZE };
  }

  private async assetStatus(assetId: string): Promise<VideoStatus> {
    const reply = await this.request<{ data: MuxAsset }>(
      "read asset",
      "GET",
      `/video/v1/assets/${encodeURIComponent(assetId)}`,
      undefined,
      [404],
    );
    if (reply.status === 404) {
      return missing("Mux no longer has this video");
    }
    const asset = reply.body?.data;
    if (!asset) {
      throw new Error(`Mux answered no asset for ${assetId}`);
    }
    if (asset.status === "errored") {
      return {
        state: "failed",
        stage: "processing",
        reason: asset.errors?.messages?.join(" ") || "Mux could not encode the video",
        ...(asset.errors?.type ? { code: asset.errors.type } : {}),
      };
    }
    const playbackId = asset.playback_ids?.find((p) => p.policy === "signed")?.id;
    const key = playbackId ? `asset:${assetId}:${playbackId}` : undefined;
    if (asset.status === "preparing") {
      return { state: "processing", ...(key ? { key } : {}) };
    }
    if (asset.status !== "ready") {
      throw new Error(`Mux asset ${assetId} has an unknown status: ${asset.status}`);
    }
    if (!key) {
      throw new Error(`Mux asset ${assetId} has no signed playback id`);
    }
    return { state: "ready", key, durationSeconds: asset.duration ?? null };
  }

  private async readUpload(uploadId: string): Promise<MuxUpload | null> {
    const reply = await this.request<{ data: MuxUpload }>(
      "read upload",
      "GET",
      `/video/v1/uploads/${encodeURIComponent(uploadId)}`,
      undefined,
      [404],
    );
    if (reply.status === 404) {
      return null;
    }
    if (!reply.body?.data) {
      throw new Error(`Mux answered no upload for ${uploadId}`);
    }
    return reply.body.data;
  }

  private async deleteAsset(assetId: string): Promise<void> {
    const path = `/video/v1/assets/${encodeURIComponent(assetId)}`;
    await this.request("delete asset", "DELETE", path, undefined, [404]);
  }

  private async request<T>(
    operation: string,
    method: string,
    path: string,
    body?: unknown,
    allowed: number[] = [],
  ): Promise<MuxReply<T>> {
    const { response, text } = await this.send(operation, `${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: this.authorization,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (allowed.includes(response.status)) {
      return { status: response.status, body: null };
    }
    if (!response.ok) {
      const { status, headers } = response;
      const message = `Mux ${method} ${path.split("?")[0]} answered ${status}: ${errorText(text)}`;
      throw status === 429 || status >= 500
        ? new PassingFailure(message, retryWait(headers))
        : new Error(message);
    }
    try {
      return { status: response.status, body: text ? (JSON.parse(text) as T) : null };
    } catch {
      throw new Error(
        `Mux answered ${response.status} to ${operation} with a body that is not JSON`,
      );
    }
  }

  private async send(
    operation: string,
    url: string,
    init: RequestInit,
  ): Promise<{ response: Response; text: string }> {
    const signal = AbortSignal.timeout(this.requestTimeoutMs);
    try {
      const response = await this.fetch(url, { ...init, signal });
      return { response, text: await response.text() };
    } catch (cause) {
      if (signal.aborted) {
        throw new PassingFailure(
          `Mux did not answer in ${this.requestTimeoutMs / 1000} s: ${operation}`,
          RETRY_WAIT_MS,
        );
      }
      throw new PassingFailure(
        `Mux could not be reached for ${operation}: ${messageOf(cause)}`,
        RETRY_WAIT_MS,
        { cause },
      );
    }
  }

  private readNotification(
    secret: string,
    request: VideoNotificationRequest,
  ): VideoNotification | null {
    this.verify(secret, request);
    const event = parseObject(request.rawBody.toString("utf8"));
    const type = event?.type;
    if (typeof type !== "string") {
      throw new InvalidVideoNotificationError("malformed");
    }
    if (!ASSET_EVENTS.has(type) && !UPLOAD_EVENTS.has(type)) {
      return null;
    }
    const data = asObject(event?.data);
    if (!data) {
      throw new InvalidVideoNotificationError("malformed");
    }
    if (ASSET_EVENTS.has(type)) {
      return parsePassthrough(data.passthrough);
    }
    if (typeof data.id !== "string" || !data.id) {
      throw new InvalidVideoNotificationError("malformed");
    }
    return { key: `upload:${data.id}` };
  }

  private verify(secret: string, request: VideoNotificationRequest): void {
    const header = Object.entries(request.headers).find(
      ([name]) => name.toLowerCase() === "mux-signature",
    )?.[1];
    const fields = (header ?? "").split(",").map((field) => field.trim().split("="));
    const timestamp = fields.find(([name]) => name === "t")?.[1] ?? "";
    const expected = Buffer.from(
      createHmac("sha256", secret).update(`${timestamp}.`).update(request.rawBody).digest("hex"),
    );
    const matches = fields.some(([name, value]) => {
      const given = Buffer.from(value ?? "");
      return name === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
    });
    const age = Math.abs(this.now().getTime() / 1000 - Number(timestamp));
    if (!matches || !/^\d+$/.test(timestamp) || age > TIMESTAMP_TOLERANCE_SECONDS) {
      throw new InvalidVideoNotificationError("signature");
    }
  }
}

function retryWait(headers: Headers): number {
  const seconds = Number(headers.get("Retry-After"));
  return seconds > 0 ? Math.min(seconds * 1000, MAX_RETRY_WAIT_MS) : RETRY_WAIT_MS;
}

function messageOf(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const inner =
    error instanceof AggregateError
      ? error.errors.map(messageOf).join("; ")
      : error.cause === undefined
        ? ""
        : messageOf(error.cause);
  return inner || error.message || error.name;
}

function readSigningKey(value: string): KeyObject {
  try {
    return createPrivateKey(Buffer.from(value, "base64").toString("utf8"));
  } catch {
    throw new Error("Mux signingKey must be the base64-encoded PEM private key");
  }
}

function readUploadExpiry(value = 86400): number {
  if (!Number.isInteger(value) || value < 60 || value > 604800) {
    throw new Error("Mux uploadExpirySeconds must be an integer from 60 to 604800");
  }
  return value;
}

type MuxKey =
  { kind: "upload"; uploadId: string } | { kind: "asset"; assetId: string; playbackId: string };

function parseKey(key: string): MuxKey {
  const [kind, id, playbackId] = key.split(":");
  if (kind === "upload" && id) {
    return { kind, uploadId: id };
  }
  if (kind === "asset" && id && playbackId) {
    return { kind, assetId: id, playbackId };
  }
  throw new Error(`Not a Mux video key: ${key}`);
}

function parsePassthrough(value: unknown): { orgId: string; assetId: string } | null {
  if (typeof value !== "string") {
    return null;
  }
  const separator = value.indexOf(":");
  const orgId = value.slice(0, separator);
  const assetId = value.slice(separator + 1);
  return separator > 0 && assetId ? { orgId, assetId } : null;
}

function missing(reason: string): VideoStatus {
  return { state: "failed", stage: "missing", reason };
}

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    return asObject(JSON.parse(text));
  } catch {
    return null;
  }
}

function errorText(body: string): string {
  const error = asObject(parseObject(body)?.error);
  const messages = Array.isArray(error?.messages) ? error.messages.join(" ") : "";
  return messages || body.slice(0, 200);
}
