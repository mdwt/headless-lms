import { createHmac, createPrivateKey, sign, timingSafeEqual, type KeyObject } from "node:crypto";
import {
  InvalidVideoNotificationError,
  VideoUploadRefusedError,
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

export interface CloudflareStreamConfig {
  accountId: string;
  apiToken: string;
  customerCode: string;
  signingKeyId: string;
  signingKey: string;
  maxDurationSeconds?: number;
  uploadExpirySeconds?: number;
  webhookSecret?: string;
  apiBaseUrl?: string;
}

export interface CloudflareStreamDeps {
  fetch?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  requestTimeoutMs?: number;
}

interface Answer {
  action: string;
  ok: boolean;
  status: number;
  headers: Headers;
  body: string;
}

interface StreamVideo {
  size?: number;
  duration?: number;
  status?: {
    state?: string;
    pctComplete?: string;
    errorReasonCode?: string;
    errorReasonText?: string;
  };
}

interface StorageUsage {
  totalStorageMinutes?: number;
}

interface MinutesViewed {
  data?: {
    viewer?: {
      accounts?: {
        streamMinutesViewedAdaptiveGroups: {
          sum: { minutesViewed: number };
          dimensions: { creator: string };
        }[];
      }[];
    };
  } | null;
  errors?: { message: string }[] | null;
}

const CHUNK_SIZE = 50 * 1024 * 1024;
const MAX_TOKEN_SECONDS = 24 * 60 * 60;
const NOTIFICATION_TOLERANCE_SECONDS = 300;
const REQUEST_TIMEOUT_MS = 10_000;
const STORAGE_CALLS_IN_FLIGHT = 5;
const MAX_STORAGE_REQUESTS = 600;
const LAST_STORAGE_REQUEST_MS = 120_000;
const RETRY_WAIT_MS = 500;
const MAX_STORAGE_RETRIES = 8;
const MAX_STORAGE_FAILURES = 3;
const MAX_RATE_LIMIT_WAIT_SECONDS = 2;
const RATE_LIMIT_WAIT_SECONDS = 1;
const MAX_RETRY_WAIT_SECONDS = 5;
const CHECK_TRIES = 3;

class PassingFailure extends Error {
  constructor(
    message: string,
    readonly waitMs: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export class CloudflareStreamVideoHost implements VideoHost {
  readonly id = "cloudflare";
  readonly notification?: (request: VideoNotificationRequest) => Promise<VideoNotification | null>;

  private readonly config: CloudflareStreamConfig;
  private readonly signingKey: KeyObject;
  private readonly maxDurationSeconds: number;
  private readonly uploadExpirySeconds: number;
  private readonly apiBaseUrl: string;
  private readonly fetch: typeof fetch;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly requestTimeoutMs: number;

  constructor(config: CloudflareStreamConfig, deps: CloudflareStreamDeps = {}) {
    if (!/^[\x21-\x7e]+$/.test(config.apiToken)) {
      throw new Error(
        "Cloudflare Stream apiToken must not be empty or hold whitespace, control or non-ASCII characters",
      );
    }
    if (!/^[a-z0-9]+$/.test(config.customerCode)) {
      throw new Error(
        "Cloudflare Stream customerCode must be the lower-case letters and digits between customer- and .cloudflarestream.com",
      );
    }
    this.config = config;
    this.signingKey = readSigningKey(config.signingKey);
    this.maxDurationSeconds = readCount("maxDurationSeconds", config.maxDurationSeconds ?? 14400);
    this.uploadExpirySeconds = readCount(
      "uploadExpirySeconds",
      config.uploadExpirySeconds ?? 21600,
    );
    this.apiBaseUrl = (config.apiBaseUrl ?? "https://api.cloudflare.com/client/v4").replace(
      /\/+$/,
      "",
    );
    this.fetch = deps.fetch ?? fetch;
    this.now = deps.now ?? (() => new Date());
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.requestTimeoutMs = deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    const { webhookSecret } = config;
    if (webhookSecret) {
      this.notification = async (request) => this.readNotification(request, webhookSecret);
    }
  }

  async check(): Promise<VideoHostCheck> {
    const answer = await this.keysAnswer();
    if (typeof answer === "string") {
      return { unchecked: [answer] };
    }
    if (!answer.ok) {
      throw new Error(
        `Cloudflare Stream answered ${answer.status} to a list of the account's signing keys, so the account id or the API token is wrong: ${reasonIn(answer)}`,
      );
    }
    const keys = resultOf<{ id?: unknown; key_id?: unknown }[]>(answer);
    const { signingKeyId } = this.config;
    if (!keys.some(({ id, key_id }) => id === signingKeyId || key_id === signingKeyId)) {
      throw new Error(
        `Cloudflare Stream has no signing key with the id ${signingKeyId}, so every playback link would be refused. Set CLOUDFLARE_STREAM_SIGNING_KEY_ID to the id of a key of the account.`,
      );
    }
    return { unchecked: [] };
  }

  private async keysAnswer(): Promise<Answer | string> {
    const what = "Cloudflare Stream could not be asked whether the account, API token and signing key work";
    for (let attempt = 1; ; attempt += 1) {
      try {
        const answer = await this.send(
          "list the signing keys",
          "GET",
          `${this.streamUrl()}/keys`,
        );
        const passing = answer.status === 429 || answer.status >= 500;
        if (!passing) {
          return answer;
        }
        if (attempt === CHECK_TRIES) {
          return `${what}: it answered ${answer.status}`;
        }
      } catch (error) {
        if (attempt === CHECK_TRIES) {
          return `${what}: ${messageOf(error)}`;
        }
      }
      await this.sleep(RETRY_WAIT_MS);
    }
  }

  async createUpload(input: VideoUploadInput): Promise<VideoUploadPlan> {
    const expiry = new Date(this.now().getTime() + this.uploadExpirySeconds * 1000);
    const answer = await this.send(
      "create the upload",
      "POST",
      `${this.streamUrl()}?direct_user=true`,
      {
        headers: {
          "Tus-Resumable": "1.0.0",
          "Upload-Length": String(input.size),
          "Upload-Creator": input.orgId,
          "Upload-Metadata": [
            `maxDurationSeconds ${base64(String(this.maxDurationSeconds))}`,
            "requiresignedurls",
            `expiry ${base64(expiry.toISOString().replace(/\.\d+Z$/, "Z"))}`,
            `name ${base64(`${input.orgId}/${input.assetId}`)}`,
          ].join(","),
        },
      },
    );
    const overLimits = answer.status === 429 && !answer.headers.has("retry-after");
    if (answer.status === 413 || overLimits) {
      throw new VideoUploadRefusedError(reasonIn(answer));
    }
    const { headers } = expectOk(answer);
    const key = headers.get("stream-media-id");
    const url = headers.get("Location");
    if (!key || !url) {
      throw new Error(
        "Cloudflare Stream created an upload without a stream-media-id or a Location header",
      );
    }
    return {
      key,
      upload: {
        protocol: "tus",
        url,
        create: false,
        headers: {},
        metadata: {},
        chunkSize: CHUNK_SIZE,
        expiresInSeconds: this.uploadExpirySeconds,
      },
    };
  }

  async uploaded(video: HostedVideo): Promise<VideoStatus> {
    return this.status(video);
  }

  async status(video: HostedVideo): Promise<VideoStatus> {
    const answer = await this.send("read the video", "GET", this.videoUrl(video.key));
    if (answer.status === 404) {
      return {
        state: "failed",
        stage: "missing",
        reason: "Cloudflare Stream no longer has the video",
      };
    }
    return toStatus(resultOf<StreamVideo>(expectOk(answer)));
  }

  async playback(key: string, input: { expiresInSeconds: number }): Promise<VideoPlayback> {
    const { customerCode, signingKeyId } = this.config;
    const lifetime = Math.min(input.expiresInSeconds, MAX_TOKEN_SECONDS);
    const unsigned = [
      { alg: "RS256", kid: signingKeyId },
      { sub: key, kid: signingKeyId, exp: Math.floor(this.now().getTime() / 1000) + lifetime },
    ]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .join(".");
    const signature = sign("RSA-SHA256", Buffer.from(unsigned), this.signingKey);
    const token = `${unsigned}.${signature.toString("base64url")}`;
    return {
      url: `https://customer-${customerCode}.cloudflarestream.com/${token}/manifest/video.m3u8`,
      delivery: "hls",
    };
  }

  async remove(key: string): Promise<void> {
    await this.twice(
      async () => {
        const answer = await this.send("delete the video", "DELETE", this.videoUrl(key));
        if (answer.status !== 404) {
          expectOk(answer);
        }
      },
      (error) => error instanceof PassingFailure,
    );
  }

  async usage(input: {
    orgIds: string[];
    from: Date;
    to: Date;
  }): Promise<Record<string, VideoUsage>> {
    const { orgIds } = input;
    if (orgIds.length === 0) {
      return {};
    }
    const startedAt = this.now().getTime();
    const viewed = await this.twice(
      () => this.minutesViewed(input),
      () => true,
    );
    const stored = await this.minutesStored(orgIds, startedAt);
    return Object.fromEntries(
      orgIds.map((orgId) => {
        const minutes = stored.get(orgId);
        return [
          orgId,
          {
            deliveredSeconds: (viewed.get(orgId) ?? 0) * 60,
            storedSeconds: minutes === undefined ? null : minutes * 60,
            storedBytes: null,
          },
        ];
      }),
    );
  }

  private async minutesViewed(input: {
    orgIds: string[];
    from: Date;
    to: Date;
  }): Promise<Map<string, number>> {
    const query = `query MinutesViewedByCreator($accountTag: string!, $start: Time!, $end: Time!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      streamMinutesViewedAdaptiveGroups(
        filter: { datetime_geq: $start, datetime_lt: $end, creator_in: ${JSON.stringify(input.orgIds)} }
        limit: ${input.orgIds.length}
      ) {
        sum { minutesViewed }
        dimensions { creator }
      }
    }
  }
}`;
    const answer = await this.send(
      "read the minutes viewed",
      "POST",
      `${this.apiBaseUrl}/graphql`,
      {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          variables: {
            accountTag: this.config.accountId,
            start: input.from.toISOString(),
            end: input.to.toISOString(),
          },
        }),
      },
    );
    const { data, errors } = bodyOf<MinutesViewed>(expectOk(answer));
    const groups = data?.viewer?.accounts?.[0]?.streamMinutesViewedAdaptiveGroups;
    if (errors?.length || !groups) {
      const reason = errors?.map(({ message }) => message).join("; ") || "no account in the answer";
      throw new Error(`Cloudflare Stream could not read the minutes viewed: ${reason}`);
    }
    return new Map(groups.map(({ dimensions, sum }) => [dimensions.creator, sum.minutesViewed]));
  }

  private async minutesStored(orgIds: string[], startedAt: number): Promise<Map<string, number>> {
    const stored = new Map<string, number>();
    const waiting = [...orgIds];
    let stopped = false;
    let requests = 0;
    let retries = 0;
    let failures = 0;
    let pause: Promise<void> | null = null;
    const ask = async (orgId: string) => {
      let retried = false;
      for (;;) {
        await pause;
        stopped ||=
          requests === MAX_STORAGE_REQUESTS ||
          this.now().getTime() - startedAt > LAST_STORAGE_REQUEST_MS;
        if (stopped) {
          return;
        }
        requests += 1;
        const paused = pause !== null;
        const answer = await this.send(
          "read the minutes stored",
          "GET",
          `${this.streamUrl()}/storage-usage?creator=${encodeURIComponent(orgId)}`,
        ).catch(() => null);
        const minutes = answer && storageMinutesIn(answer);
        if (minutes !== null) {
          stored.set(orgId, minutes);
          return;
        }
        if (answer?.status === 401 || answer?.status === 403) {
          stopped = true;
          return;
        }
        if (answer?.status === 429) {
          const seconds = retryAfterIn(answer);
          if (paused || seconds === null || seconds > MAX_RATE_LIMIT_WAIT_SECONDS) {
            stopped = true;
            return;
          }
          pause ??= this.sleep(seconds * 1000);
          continue;
        }
        if (retried || retries === MAX_STORAGE_RETRIES) {
          failures += 1;
          stopped ||= failures === MAX_STORAGE_FAILURES;
          return;
        }
        retried = true;
        retries += 1;
        await this.sleep(RETRY_WAIT_MS);
      }
    };
    const work = async () => {
      while (!stopped) {
        const orgId = waiting.shift();
        if (orgId === undefined) {
          return;
        }
        await ask(orgId);
      }
    };
    await Promise.all(Array.from({ length: STORAGE_CALLS_IN_FLIGHT }, work));
    return stored;
  }

  private readNotification(
    request: VideoNotificationRequest,
    secret: string,
  ): VideoNotification | null {
    const signature = Object.entries(request.headers).find(
      ([name]) => name.toLowerCase() === "webhook-signature",
    )?.[1];
    const fields = new Map(
      (signature ?? "").split(",").map((field) => {
        const [name = "", value = ""] = field.trim().split("=");
        return [name, value] as const;
      }),
    );
    const time = fields.get("time") ?? "";
    const given = Buffer.from(fields.get("sig1") ?? "");
    const expected = Buffer.from(
      createHmac("sha256", secret).update(`${time}.`).update(request.rawBody).digest("hex"),
    );
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new InvalidVideoNotificationError("signature");
    }
    const age = Math.abs(this.now().getTime() / 1000 - Number(time));
    if (!/^\d+$/.test(time) || age > NOTIFICATION_TOLERANCE_SECONDS) {
      throw new InvalidVideoNotificationError("signature");
    }
    const { creator, meta } = readEvent(request.rawBody);
    const name = meta?.name;
    if (typeof creator !== "string" || !creator || typeof name !== "string") {
      return null;
    }
    const assetId = name.startsWith(`${creator}/`) ? name.slice(creator.length + 1) : "";
    return assetId && !assetId.includes("/") ? { orgId: creator, assetId } : null;
  }

  private streamUrl(): string {
    return `${this.apiBaseUrl}/accounts/${this.config.accountId}/stream`;
  }

  private videoUrl(key: string): string {
    return `${this.streamUrl()}/${encodeURIComponent(key)}`;
  }

  private async twice<T>(run: () => Promise<T>, again: (error: unknown) => boolean): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (!again(error)) {
        throw error;
      }
      await this.sleep(error instanceof PassingFailure ? error.waitMs : RETRY_WAIT_MS);
      return run();
    }
  }

  private async send(
    action: string,
    method: string,
    url: string,
    init: { headers?: Record<string, string>; body?: string } = {},
  ): Promise<Answer> {
    const signal = AbortSignal.timeout(this.requestTimeoutMs);
    try {
      const response = await this.fetch(url, {
        method,
        headers: { Authorization: `Bearer ${this.config.apiToken}`, ...init.headers },
        signal,
        ...(init.body === undefined ? {} : { body: init.body }),
      });
      return {
        action,
        ok: response.ok,
        status: response.status,
        headers: response.headers,
        body: await response.text(),
      };
    } catch (cause) {
      if (signal.aborted) {
        const seconds = this.requestTimeoutMs / 1000;
        throw new PassingFailure(
          `Cloudflare Stream did not answer in ${seconds} s: ${action}`,
          RETRY_WAIT_MS,
          { cause },
        );
      }
      throw new PassingFailure(
        `Cloudflare Stream could not be reached for ${action}: ${messageOf(cause)}`,
        RETRY_WAIT_MS,
        { cause },
      );
    }
  }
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

function base64(value: string): string {
  return Buffer.from(value).toString("base64");
}

function readSigningKey(pem: string): KeyObject {
  try {
    return createPrivateKey(Buffer.from(pem, "base64"));
  } catch (cause) {
    throw new Error(
      "Cloudflare Stream signingKey must be the base64 pem value that creating the key returned",
      { cause },
    );
  }
}

function readCount(option: string, value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`Cloudflare Stream ${option} must be a positive integer`);
  }
  return value;
}

function toStatus({ size, duration, status }: StreamVideo): VideoStatus {
  switch (status?.state) {
    case "pendingupload":
      return { state: "awaiting-upload" };
    case "downloading":
    case "queued":
    case "inprogress": {
      const percent = Math.floor(Number.parseFloat(status.pctComplete ?? ""));
      return { state: "processing", ...(Number.isNaN(percent) ? {} : { percent }) };
    }
    case "ready":
      return {
        state: "ready",
        ...(size && size > 0 ? { size } : {}),
        durationSeconds: duration && duration > 0 ? duration : null,
      };
    case "error":
      return {
        state: "failed",
        stage: "processing",
        reason: status.errorReasonText || "Cloudflare Stream could not process the video",
        ...(status.errorReasonCode ? { code: status.errorReasonCode } : {}),
      };
    default:
      throw new Error(`Cloudflare Stream answered an unknown video state: ${status?.state}`);
  }
}

function readEvent(rawBody: Buffer): { creator?: unknown; meta?: { name?: unknown } | null } {
  let event: unknown;
  try {
    event = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new InvalidVideoNotificationError("malformed");
  }
  if (typeof event !== "object" || event === null || Array.isArray(event)) {
    throw new InvalidVideoNotificationError("malformed");
  }
  return event;
}

function expectOk(answer: Answer): Answer {
  if (!answer.ok) {
    const { action, status } = answer;
    const message = `Cloudflare Stream answered ${status} to ${action}: ${reasonIn(answer)}`;
    if (status === 429) {
      const seconds = retryAfterIn(answer) ?? RATE_LIMIT_WAIT_SECONDS;
      throw new PassingFailure(message, Math.min(seconds, MAX_RETRY_WAIT_SECONDS) * 1000);
    }
    throw status >= 500 ? new PassingFailure(message, RETRY_WAIT_MS) : new Error(message);
  }
  return answer;
}

function bodyOf<T>(answer: Answer): T {
  let body: unknown;
  try {
    body = JSON.parse(answer.body);
  } catch {
    throw unreadable(answer);
  }
  if (typeof body !== "object" || body === null) {
    throw unreadable(answer);
  }
  return body as T;
}

function resultOf<T>(answer: Answer): T {
  const { result } = bodyOf<{ result?: T | null }>(answer);
  if (typeof result !== "object" || result === null) {
    throw unreadable(answer);
  }
  return result;
}

function unreadable({ action, status }: Answer): Error {
  return new Error(
    `Cloudflare Stream answered ${status} to ${action} with a body that cannot be read`,
  );
}

function storageMinutesIn(answer: Answer): number | null {
  if (!answer.ok) {
    return null;
  }
  try {
    return resultOf<StorageUsage>(answer).totalStorageMinutes ?? null;
  } catch {
    return null;
  }
}

function retryAfterIn({ headers }: Answer): number | null {
  const seconds = headers.get("retry-after") ?? "";
  return /^\d+$/.test(seconds) ? Number(seconds) : null;
}

function reasonIn({ status, body }: Answer): string {
  try {
    const { errors } = JSON.parse(body) as { errors?: { message?: string }[] };
    const messages = (errors ?? []).flatMap(({ message }) => (message ? [message] : []));
    if (messages.length > 0) {
      return messages.join("; ");
    }
  } catch {
    return body.trim().slice(0, 200) || `HTTP ${status}`;
  }
  return `HTTP ${status}`;
}
