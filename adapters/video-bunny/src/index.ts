import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  InvalidVideoNotificationError,
  type HostedVideo,
  type VideoHost,
  type VideoNotification,
  type VideoNotificationRequest,
  type VideoPlayback,
  type VideoStatus,
  type VideoUploadInput,
  type VideoUploadPlan,
  type VideoUsage,
} from "@headless-lms/core/types";

export interface BunnyStreamConfig {
  libraryId: string;
  apiKey: string;
  cdnHostname: string;
  tokenKey: string;
  uploadExpirySeconds?: number;
  webhookKey?: string;
  apiBaseUrl?: string;
}

export interface BunnyStreamDeps {
  fetch?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

interface Video {
  guid: string;
  status: number;
  length: number;
  storageSize: number;
  encodeProgress: number;
  transcodingMessages?: { level?: number; message?: string | null }[] | null;
}

interface Collection {
  guid: string;
  name: string;
  totalSize: number;
}

interface Page<T> {
  totalItems: number;
  items: T[] | null;
}

const PAGE_SIZE = 1000;
const STATISTICS_IN_FLIGHT = 5;
const THROTTLE_RETRIES = 5;
const THROTTLE_WAIT_MS = 1000;
const REQUEST_THROTTLE_WAIT_MS = 5000;
const ERROR_LEVEL = 3;

export class BunnyStreamVideoHost implements VideoHost {
  readonly id = "bunny";
  readonly notification?: (request: VideoNotificationRequest) => Promise<VideoNotification | null>;

  private readonly config: BunnyStreamConfig;
  private readonly apiBaseUrl: string;
  private readonly uploadExpirySeconds: number;
  private readonly fetch: typeof fetch;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(config: BunnyStreamConfig, deps: BunnyStreamDeps = {}) {
    this.config = config;
    this.apiBaseUrl = (config.apiBaseUrl ?? "https://video.bunnycdn.com").replace(/\/+$/, "");
    this.uploadExpirySeconds = config.uploadExpirySeconds ?? 86400;
    this.fetch = deps.fetch ?? fetch;
    this.now = deps.now ?? (() => new Date());
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const { webhookKey } = config;
    if (webhookKey) {
      this.notification = async (request) => this.readNotification(request, webhookKey);
    }
  }

  async createUpload(input: VideoUploadInput): Promise<VideoUploadPlan> {
    const collection = await this.collectionFor(input.orgId);
    const title = `${input.orgId}/${input.assetId}`;
    const { guid } = await this.json<Video>("POST", "/videos", {
      title,
      collectionId: collection,
    });
    const expire = String(this.unixNow() + this.uploadExpirySeconds);
    const signature = createHash("sha256")
      .update(`${this.config.libraryId}${this.config.apiKey}${expire}${guid}`)
      .digest("hex");
    return {
      key: guid,
      upload: {
        protocol: "tus",
        url: `${this.apiBaseUrl}/tusupload`,
        create: true,
        headers: {
          AuthorizationSignature: signature,
          AuthorizationExpire: expire,
          VideoId: guid,
          LibraryId: this.config.libraryId,
        },
        metadata: { filetype: input.contentType, title, collection },
        chunkSize: null,
        expiresInSeconds: this.uploadExpirySeconds,
      },
    };
  }

  uploaded(video: HostedVideo): Promise<VideoStatus> {
    return this.status(video);
  }

  async status({ key }: HostedVideo): Promise<VideoStatus> {
    const response = await this.request("GET", videoPath(key));
    if (response.status === 404) {
      return { state: "failed", stage: "missing", reason: "Bunny no longer has the video" };
    }
    return toStatus((await this.ok(response).json()) as Video);
  }

  async playback(
    key: string,
    input: { expiresInSeconds: number; filename?: string },
  ): Promise<VideoPlayback> {
    const directory = `/${key}/`;
    const expires = this.unixNow() + input.expiresInSeconds;
    const token = createHmac("sha256", this.config.tokenKey)
      .update(`${directory}${expires}token_path=${directory}`)
      .digest("base64url");
    const query = `bcdn_token=HS256-${token}&expires=${expires}&token_path=${encodeURIComponent(directory)}`;
    return {
      url: `https://${this.config.cdnHostname}/${query}${directory}playlist.m3u8`,
      delivery: "hls",
    };
  }

  async remove(key: string): Promise<void> {
    const response = await this.request("DELETE", videoPath(key));
    if (response.status !== 404) {
      this.ok(response);
    }
  }

  async usage(input: {
    orgIds: string[];
    from: Date;
    to: Date;
  }): Promise<Record<string, VideoUsage>> {
    const usage = new Map(
      input.orgIds.map((orgId) => [orgId, { deliveredSeconds: 0, storedBytes: 0, videos: 0 }]),
    );
    const videos: { orgId: string; guid: string }[] = [];
    for await (const collection of this.pages<Collection>("/collections", {})) {
      const figures = usage.get(collection.name);
      if (!figures) {
        continue;
      }
      figures.storedBytes += collection.totalSize;
      const search = { collection: collection.guid };
      for await (const video of this.pages<Video>("/videos", search)) {
        videos.push({ orgId: collection.name, guid: video.guid });
        figures.videos += 1;
      }
    }

    let next = 0;
    const readStatistics = async () => {
      while (next < videos.length) {
        const video = videos[next++]!;
        const seconds = await this.watchedSeconds(video.guid, input.from, input.to).catch(
          (error: unknown) => {
            next = videos.length;
            throw error;
          },
        );
        usage.get(video.orgId)!.deliveredSeconds += seconds;
      }
    };
    await Promise.all(Array.from({ length: STATISTICS_IN_FLIGHT }, readStatistics));

    return Object.fromEntries(
      [...usage].map(([orgId, { deliveredSeconds, storedBytes, videos }]) => [
        orgId,
        {
          deliveredSeconds: videos > 0 && deliveredSeconds === 0 ? null : deliveredSeconds,
          storedSeconds: null,
          storedBytes,
        },
      ]),
    );
  }

  private async watchedSeconds(guid: string, from: Date, to: Date): Promise<number> {
    const query = new URLSearchParams({
      videoGuid: guid,
      dateFrom: from.toISOString(),
      dateTo: to.toISOString(),
    });
    const response = await this.throttled(`/statistics?${query}`);
    if (response.status === 404) {
      return 0;
    }
    const { watchTimeChart } = (await this.ok(response).json()) as {
      watchTimeChart?: Record<string, number> | null;
    };
    const firstDay = from.toISOString().slice(0, 10);
    return Object.entries(watchTimeChart ?? {})
      .filter(([bucket]) => {
        if (!/^\d{4}-\d{2}-\d{2}/.test(bucket)) {
          throw new Error(`Bunny Stream answered the unknown watch time key ${bucket}`);
        }
        const day = bucket.slice(0, 10);
        return day >= firstDay && Date.parse(`${day}T00:00:00Z`) < to.getTime();
      })
      .reduce((total, [, seconds]) => total + seconds, 0);
  }

  private async collectionFor(orgId: string): Promise<string> {
    const matches = this.pages<Collection>(
      "/collections",
      { search: orgId },
      REQUEST_THROTTLE_WAIT_MS,
    );
    for await (const collection of matches) {
      if (collection.name === orgId) {
        return collection.guid;
      }
    }
    const created = await this.json<Collection>("POST", "/collections", { name: orgId });
    return created.guid;
  }

  private async *pages<T extends { guid: string }>(
    path: string,
    filter: Record<string, string>,
    maxWaitMs = Infinity,
  ): AsyncGenerator<T> {
    const yielded = new Set<string>();
    let seen = 0;
    for (let page = 1; ; page += 1) {
      const query = new URLSearchParams({
        page: String(page),
        itemsPerPage: String(PAGE_SIZE),
        ...filter,
      });
      const response = await this.throttled(`${path}?${query}`, maxWaitMs);
      const { items, totalItems } = (await this.ok(response).json()) as Page<T>;
      for (const item of items ?? []) {
        if (!yielded.has(item.guid)) {
          yielded.add(item.guid);
          yield item;
        }
      }
      seen += items?.length ?? 0;
      if (!items?.length || seen >= totalItems) {
        return;
      }
    }
  }

  private async throttled(path: string, maxWaitMs = Infinity): Promise<Response> {
    for (let retry = 0; ; retry += 1) {
      const response = await this.request("GET", path);
      if (response.status !== 429 || retry === THROTTLE_RETRIES) {
        return response;
      }
      const after = Number(response.headers.get("Retry-After"));
      const wait = after > 0 ? after * 1000 : THROTTLE_WAIT_MS * 2 ** retry;
      await this.sleep(Math.min(wait, maxWaitMs));
    }
  }

  private async json<T>(method: string, path: string, body: unknown): Promise<T> {
    return (await this.ok(await this.request(method, path, body)).json()) as T;
  }

  private request(method: string, path: string, body?: unknown): Promise<Response> {
    const url = `${this.apiBaseUrl}/library/${encodeURIComponent(this.config.libraryId)}${path}`;
    return this.fetch(url, {
      method,
      headers: {
        AccessKey: this.config.apiKey,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  private ok(response: Response): Response {
    if (!response.ok) {
      throw new Error(`Bunny Stream answered ${response.status}`);
    }
    return response;
  }

  private readNotification(
    request: VideoNotificationRequest,
    webhookKey: string,
  ): VideoNotification | null {
    const headers = new Map(
      Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(), value]),
    );
    const expected = Buffer.from(
      createHmac("sha256", webhookKey).update(request.rawBody).digest("hex"),
    );
    const received = Buffer.from(headers.get("x-bunnystream-signature") ?? "");
    if (
      headers.get("x-bunnystream-signature-version") !== "v1" ||
      headers.get("x-bunnystream-signature-algorithm") !== "hmac-sha256" ||
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    ) {
      throw new InvalidVideoNotificationError("signature");
    }
    let event: { VideoLibraryId?: unknown; VideoGuid?: unknown } | null;
    try {
      event = JSON.parse(request.rawBody.toString("utf8")) as typeof event;
    } catch {
      throw new InvalidVideoNotificationError("malformed");
    }
    const { VideoLibraryId: library, VideoGuid: guid } = event ?? {};
    if (typeof library !== "number" || typeof guid !== "string" || guid === "") {
      throw new InvalidVideoNotificationError("malformed");
    }
    return String(library) === this.config.libraryId ? { key: guid } : null;
  }

  private unixNow(): number {
    return Math.floor(this.now().getTime() / 1000);
  }
}

function videoPath(guid: string): string {
  return `/videos/${encodeURIComponent(guid)}`;
}

function toStatus(video: Video): VideoStatus {
  switch (video.status) {
    case 0:
      return { state: "awaiting-upload" };
    case 1:
    case 2:
    case 3:
    case 7:
    case 8:
      return { state: "processing", percent: video.encodeProgress };
    case 4:
      return {
        state: "ready",
        durationSeconds: video.length,
        size: video.storageSize,
      };
    case 5:
      return {
        state: "failed",
        stage: "processing",
        reason: reasonFrom(video, "Bunny could not encode the video"),
      };
    case 6:
      return { state: "failed", stage: "upload", reason: reasonFrom(video, "The upload failed") };
    default:
      throw new Error(`Bunny Stream answered the unknown video status ${video.status}`);
  }
}

function reasonFrom(video: Video, fallback: string): string {
  const all = (video.transcodingMessages ?? []).filter(({ message }) => message?.trim());
  const errors = all.filter(({ level }) => level === ERROR_LEVEL);
  const messages = (errors.length > 0 ? errors : all).map(({ message }) => message!.trim());
  return messages.length > 0 ? messages.join("; ") : fallback;
}
