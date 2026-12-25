import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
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
import { signPath } from "./path-token.js";
import { ReadBudget, ReadFailed } from "./read-budget.js";

export interface BunnyStreamConfig {
  libraryId: string;
  apiKey: string;
  cdnHostname: string;
  tokenKey: string;
  uploadExpirySeconds?: number;
  webhookKey?: string;
  apiBaseUrl?: string;
  cdnBaseUrl?: string;
}

export interface BunnyStreamDeps {
  fetch?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  requestTimeoutMs?: number;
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

interface Read {
  operation: string;
  deadline: number;
  budget?: ReadBudget;
  reread?: boolean;
}

interface ListPage<T> {
  items: T[];
  last: boolean;
}

interface OrgFigures {
  deliveredSeconds: number;
  storedBytes: number | null;
  videos: number;
  unread: boolean;
  unlisted: boolean;
}

interface CollectionJob {
  guid: string;
  figures: OrgFigures;
  pages: AsyncGenerator<ListPage<Video>, void>;
  list: "open" | "reading" | "complete" | "failed";
  listed: Set<string>;
  waiting: string[];
  next: number;
  asked: Set<string>;
  failed: Set<string>;
  seconds: Map<string, number>;
}

interface Answer {
  operation: string;
  ok: boolean;
  status: number;
  headers: Headers;
  text: string;
}

type Verdict<T> = { value: T } | { busy: Answer } | { fatal: Error };

const PAGE_SIZE = 1000;
const USAGE_READS_IN_FLIGHT = 5;
const THROTTLE_RETRIES = 5;
const THROTTLE_WAIT_MS = 1000;
const THROTTLE_MAX_WAIT_MS = 5000;
const REQUEST_TIMEOUT_MS = 10_000;
const USAGE_DEADLINE_MS = 10 * 60_000;
const RETRY_WAIT_MS = 1000;
const REFUSAL_TEXT_WAIT_MS = 1000;
const FAILED_READS_LIMIT = 10;
const ERROR_LEVEL = 3;
const CHECK_TRIES = 3;

class ReadStopped extends Error {}

class PassingFailure extends Error {
  constructor(
    message: string,
    readonly waitMs: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

class IncompleteList extends Error {
  constructor(operation: string) {
    super(`Bunny Stream answered a list that is not complete: ${operation}`);
  }
}

function delay(ms: number, stopped?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      stopped?.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    stopped?.addEventListener("abort", end);
  });
}

async function unlessStopped<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ReadStopped) {
      return undefined;
    }
    throw error;
  }
}

async function collect<T>(pages: AsyncIterable<ListPage<T>>): Promise<T[]> {
  const collected: T[] = [];
  for await (const { items } of pages) {
    for (const item of items) {
      collected.push(item);
    }
  }
  return collected;
}

function listItems<T>(items: unknown, operation: string): T[] {
  if (items === null) {
    return [];
  }
  if (!Array.isArray(items) || items.some((item) => typeof item?.guid !== "string")) {
    throw new Error(`Bunny Stream answered a list that cannot be read: ${operation}`);
  }
  return items as T[];
}

export class BunnyStreamVideoHost implements VideoHost {
  readonly id = "bunny";
  readonly notification?: (request: VideoNotificationRequest) => Promise<VideoNotification | null>;

  private readonly config: BunnyStreamConfig;
  private readonly apiBaseUrl: string;
  private readonly cdnBaseUrl: string;
  private readonly uploadExpirySeconds: number;
  private readonly fetch: typeof fetch;
  private readonly now: () => Date;
  private readonly sleep: (ms: number, stopped?: AbortSignal) => Promise<void>;
  private readonly requestTimeoutMs: number;

  constructor(config: BunnyStreamConfig, deps: BunnyStreamDeps = {}) {
    if (!/^[\x21-\x7e]+$/.test(config.apiKey)) {
      throw new Error(
        "Bunny Stream apiKey must not be empty or hold whitespace, control or non-ASCII characters",
      );
    }
    if (!/^[a-z0-9.-]+$/i.test(config.cdnHostname)) {
      throw new Error(
        "Bunny Stream cdnHostname must be a bare host name, such as vz-abc123.b-cdn.net",
      );
    }
    if (!config.tokenKey) {
      throw new Error("Bunny Stream tokenKey must not be empty");
    }
    this.config = config;
    this.apiBaseUrl = (config.apiBaseUrl ?? "https://video.bunnycdn.com").replace(/\/+$/, "");
    this.cdnBaseUrl = (config.cdnBaseUrl ?? `https://${config.cdnHostname}`).replace(/\/+$/, "");
    if (!/^https?:\/\/[^/?#\s]+(\/[^?#\s]*)?$/.test(this.cdnBaseUrl)) {
      throw new Error("Bunny Stream cdnBaseUrl must be an http or https address with no query");
    }
    this.uploadExpirySeconds = config.uploadExpirySeconds ?? 86400;
    if (!Number.isInteger(this.uploadExpirySeconds) || this.uploadExpirySeconds < 1) {
      throw new Error("Bunny Stream uploadExpirySeconds must be a positive integer");
    }
    this.fetch = deps.fetch ?? fetch;
    this.now = deps.now ?? (() => new Date());
    const { sleep } = deps;
    this.sleep = sleep ? (ms) => sleep(ms) : delay;
    this.requestTimeoutMs = deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    const { webhookKey } = config;
    if (webhookKey) {
      this.notification = async (request) => this.readNotification(request, webhookKey);
    }
  }

  async check(): Promise<VideoHostCheck> {
    const unchecked: string[] = [];
    const library = await this.libraryAnswer();
    if (typeof library === "string") {
      unchecked.push(library);
    } else if (!library.ok) {
      throw new Error(
        `Bunny Stream answered ${library.status} to a list of the library's videos, so the library id or the API key is wrong${reasonIn(library.text) && `: ${reasonIn(library.text)}`}`,
      );
    }
    const { cdnHostname } = this.config;
    const guid = randomUUID();
    const open = await this.cdnStatus(`${this.cdnBaseUrl}/${guid}/playlist.m3u8`);
    if (open === null || open >= 500) {
      unchecked.push(
        `Bunny Stream's pull zone ${cdnHostname} could not be asked whether it requires token authentication${open === null ? "" : `: it answered ${open}`}`,
      );
      return { unchecked };
    }
    if (open !== 403) {
      throw new Error(
        `Bunny Stream's pull zone ${cdnHostname} answered ${open} to a link with no token, so anyone with a video's link can play it. Turn on token authentication for the library's pull zone.`,
      );
    }
    const { url } = await this.playback(guid, { expiresInSeconds: 60 });
    const signed = await this.cdnStatus(url);
    if (signed === null || signed >= 500) {
      unchecked.push(
        `Bunny Stream's pull zone ${cdnHostname} could not be asked whether the token key signs links it accepts${signed === null ? "" : `: it answered ${signed}`}`,
      );
    } else if (signed === 403) {
      unchecked.push(
        `Bunny Stream's pull zone ${cdnHostname} refused a signed link to a file that does not exist with 403, which can mean that BUNNY_STREAM_TOKEN_KEY is not the pull zone's token authentication key`,
      );
    }
    return { unchecked };
  }

  async createUpload(input: VideoUploadInput): Promise<VideoUploadPlan> {
    const collection = await this.collectionFor(input.orgId);
    const title = `${input.orgId}/${input.assetId}`;
    const guid = await this.create("video", "/videos", { title, collectionId: collection });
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
    const answer = await this.request("read video", "GET", videoPath(key));
    if (answer.status === 404) {
      return { state: "failed", stage: "missing", reason: "Bunny no longer has the video" };
    }
    return toStatus(bodyOf<Video>(answer));
  }

  async playback(
    key: string,
    input: { expiresInSeconds: number; filename?: string },
  ): Promise<VideoPlayback> {
    const directory = `/${key}/`;
    const expires = this.unixNow() + input.expiresInSeconds;
    const token = signPath(this.config.tokenKey, directory, expires);
    const query = `bcdn_token=${token}&expires=${expires}&token_path=${encodeURIComponent(directory)}`;
    return {
      url: `${this.cdnBaseUrl}/${query}${directory}playlist.m3u8`,
      delivery: "hls",
    };
  }

  async remove(key: string): Promise<void> {
    try {
      await this.removeOnce(key);
    } catch (error) {
      if (!(error instanceof PassingFailure)) {
        throw error;
      }
      await this.sleep(error.waitMs);
      await this.removeOnce(key);
    }
  }

  async usage(input: {
    orgIds: string[];
    from: Date;
    to: Date;
  }): Promise<Record<string, VideoUsage>> {
    const deadline = this.now().getTime() + USAGE_DEADLINE_MS - this.requestTimeoutMs;
    const budget = new ReadBudget(FAILED_READS_LIMIT);
    const read = { operation: "read usage", deadline, budget };
    const listCollections = (reread: boolean) =>
      collect(this.pages<Collection>("/collections", {}, { ...read, reread }));
    const collections = await unlessStopped(() =>
      listCollections(false).catch((error: unknown) => {
        if (error instanceof IncompleteList) {
          return listCollections(true);
        }
        throw error;
      }),
    ).catch((error: unknown) => {
      throw error instanceof ReadFailed ? error.reason : error;
    });
    if (!collections) {
      return Object.fromEntries(
        input.orgIds.map((orgId) => [
          orgId,
          { deliveredSeconds: null, storedSeconds: null, storedBytes: null },
        ]),
      );
    }

    const usage = new Map(
      input.orgIds.map((orgId): [string, OrgFigures] => [
        orgId,
        { deliveredSeconds: 0, storedBytes: 0, videos: 0, unread: false, unlisted: false },
      ]),
    );
    const position = new Map([...usage.keys()].map((orgId, index) => [orgId, index]));
    const jobs = collections
      .filter(({ name }) => usage.has(name))
      .sort((a, b) => position.get(a.name)! - position.get(b.name)!)
      .map(({ guid, name, totalSize }): CollectionJob => {
        const figures = usage.get(name)!;
        figures.storedBytes =
          figures.storedBytes === null || typeof totalSize !== "number"
            ? null
            : figures.storedBytes + totalSize;
        return {
          guid,
          figures,
          pages: this.pages("/videos", { collection: guid }, read),
          list: "open",
          listed: new Set(),
          waiting: [],
          next: 0,
          asked: new Set(),
          failed: new Set(),
          seconds: new Map(),
        };
      });

    const listPage = async (job: CollectionJob) => {
      const { figures } = job;
      job.list = "reading";
      try {
        const page = await job.pages.next();
        for (const { guid } of page.value?.items ?? []) {
          job.listed.add(guid);
          if (!job.asked.has(guid)) {
            job.waiting.push(guid);
          }
        }
        job.list = (page.value?.last ?? true) ? "complete" : "open";
        if (job.list === "complete") {
          figures.unread ||= [...job.failed].some((guid) => job.listed.has(guid));
          job.failed.clear();
        }
      } catch (error) {
        if (error instanceof IncompleteList) {
          job.pages = this.pages("/videos", { collection: job.guid }, { ...read, reread: true });
          job.listed = new Set();
          job.waiting = [];
          job.next = 0;
          job.list = "open";
          return;
        }
        job.list = "failed";
        figures.unread = true;
        figures.unlisted ||= error instanceof ReadFailed;
        throw error;
      }
    };
    const readStatistics = async (job: CollectionJob) => {
      const guid = job.waiting[job.next++]!;
      job.asked.add(guid);
      try {
        job.seconds.set(guid, await this.watchedSeconds(guid, input.from, input.to, read));
      } catch (error) {
        if (job.list === "complete") {
          job.figures.unread ||= job.listed.has(guid);
        } else {
          job.failed.add(guid);
        }
        throw error;
      }
    };
    const canList = ({ list }: CollectionJob) => list === "open";
    const canRead = ({ figures, failed, next, waiting }: CollectionJob) =>
      !figures.unread && failed.size === 0 && next < waiting.length;
    const work = async () => {
      while (!budget.stopped.aborted && this.now().getTime() < deadline) {
        const job = jobs.find((other) => canList(other) || canRead(other));
        if (!job && !jobs.some(({ list }) => list === "reading")) {
          return;
        }
        if (!job || !budget.tryOpen()) {
          await budget.changed();
          continue;
        }
        try {
          await (canList(job) ? listPage(job) : readStatistics(job));
        } catch (error) {
          if (!(error instanceof ReadFailed || error instanceof ReadStopped)) {
            budget.stop();
            throw error;
          }
        } finally {
          budget.close();
        }
      }
    };
    await Promise.all(Array.from({ length: USAGE_READS_IN_FLIGHT }, work));
    for (const { figures, list, listed, seconds } of jobs) {
      figures.unread ||= list !== "complete";
      for (const guid of figures.unread ? [] : listed) {
        const watched = seconds.get(guid);
        if (watched === undefined) {
          figures.unread = true;
          break;
        }
        figures.videos += 1;
        figures.deliveredSeconds += watched;
      }
    }

    return Object.fromEntries(
      [...usage].map(([orgId, figures]) => {
        const { deliveredSeconds, storedBytes, videos, unread, unlisted } = figures;
        const unknown = unread || (videos > 0 && deliveredSeconds === 0);
        return [
          orgId,
          {
            deliveredSeconds: unknown ? null : deliveredSeconds,
            storedSeconds: null,
            storedBytes: unlisted ? null : storedBytes,
          },
        ];
      }),
    );
  }

  private watchedSeconds(guid: string, from: Date, to: Date, read: Read): Promise<number> {
    const query = new URLSearchParams({
      videoGuid: guid,
      dateFrom: from.toISOString(),
      dateTo: to.toISOString(),
    });
    const firstDay = from.toISOString().slice(0, 10);
    const sum = (body: unknown) => {
      const { watchTimeChart: chart } = body as { watchTimeChart?: Record<string, number> | null };
      if (typeof chart !== "object" || Array.isArray(chart)) {
        throw new Error("Bunny Stream answered statistics without a watch time chart");
      }
      return Object.entries(chart ?? {})
        .filter(([bucket, seconds]) => {
          const day = bucket.slice(0, 10);
          const start = Date.parse(`${day}T00:00:00Z`);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(start)) {
            throw new Error(`Bunny Stream answered the unknown watch time key ${bucket}`);
          }
          if (typeof seconds !== "number") {
            throw new Error(`Bunny Stream answered no number for the watch time of ${bucket}`);
          }
          return day >= firstDay && start < to.getTime();
        })
        .reduce((total, [, seconds]) => total + seconds, 0);
    };
    return this.throttled(`/statistics?${query}`, read, sum);
  }

  private async removeOnce(key: string): Promise<void> {
    const answer = await this.request("remove video", "DELETE", videoPath(key));
    if (answer.status !== 404 && !answer.ok) {
      throw refusal(answer);
    }
  }

  private async collectionFor(orgId: string): Promise<string> {
    const matches = this.pages<Collection>(
      "/collections",
      { search: orgId },
      { operation: "create upload", deadline: Infinity },
    );
    for await (const { items } of matches) {
      const match = items.find(({ name }) => name === orgId);
      if (match) {
        return match.guid;
      }
    }
    return this.create("collection", "/collections", { name: orgId });
  }

  private async *pages<T extends { guid: string }>(
    path: string,
    filter: Record<string, string>,
    read: Read,
  ): AsyncGenerator<ListPage<T>, void> {
    const ids = new Set<string>();
    let seen = 0;
    let count: number | undefined;
    const wholeSoFar = (body: unknown): { items: T[]; totalItems: number } => {
      const { items: answered, totalItems } = body as Page<T>;
      if (!read.budget) {
        return { items: listItems<T>(answered, read.operation), totalItems };
      }
      if (typeof totalItems !== "number") {
        throw new Error(`Bunny Stream answered a list without a count: ${read.operation}`);
      }
      const changed = count !== undefined && totalItems !== count;
      const missing = answered === undefined && (changed || ids.size < totalItems);
      const items = missing ? [] : listItems<T>(answered, read.operation);
      const fresh = new Set(items.map(({ guid }) => guid).filter((guid) => !ids.has(guid)));
      const listed = ids.size + fresh.size;
      if (
        changed ||
        fresh.size < items.length ||
        listed > totalItems ||
        (items.length === 0 && listed < totalItems)
      ) {
        throw new IncompleteList(read.operation);
      }
      return { items, totalItems };
    };
    for (let page = 1; ; page += 1) {
      const query = new URLSearchParams({
        page: String(page),
        itemsPerPage: String(PAGE_SIZE),
        ...filter,
      });
      const { items, totalItems } = await this.throttled(`${path}?${query}`, read, wholeSoFar);
      count = totalItems;
      seen += items.length;
      for (const { guid } of items) {
        ids.add(guid);
      }
      const last = items.length === 0 || seen >= totalItems;
      yield { items, last };
      if (last) {
        return;
      }
    }
  }

  private async throttled<T>(path: string, read: Read, parse: (body: unknown) => T): Promise<T> {
    const { operation, deadline, budget, reread } = read;
    const failuresBefore = budget?.failures ?? 0;
    const isDenied = (status: number) => status === 401 || status === 403;
    const ask = async (): Promise<Verdict<T>> => {
      const answer = await this.request(operation, "GET", path, undefined, (status) => {
        if (isDenied(status)) {
          budget?.stop();
        }
      });
      if (isDenied(answer.status)) {
        return { fatal: refusal(answer) };
      }
      if (answer.status === 429 || (budget && !answer.ok)) {
        return { busy: answer };
      }
      return { value: parse(bodyOf(answer)) };
    };
    let throttles = 0;
    let retried = false;
    let lastAttempt = false;
    try {
      for (;;) {
        if (budget?.stopped.aborted || this.now().getTime() >= deadline) {
          throw new ReadStopped();
        }
        if (budget && !lastAttempt && (reread || retried || throttles === THROTTLE_RETRIES)) {
          if (!budget.tryLastAttempt()) {
            await budget.changed();
            continue;
          }
          lastAttempt = true;
        }
        let verdict: Verdict<T>;
        try {
          verdict = await ask();
        } catch (error) {
          if (!budget) {
            throw error;
          }
          if (error instanceof IncompleteList) {
            throw reread ? budget.fail(error) : error;
          }
          if (retried) {
            throw budget.fail(error);
          }
          retried = true;
          await this.pause(RETRY_WAIT_MS, read);
          continue;
        }
        if ("fatal" in verdict) {
          throw verdict.fatal;
        }
        if ("value" in verdict) {
          budget?.answered(failuresBefore);
          return verdict.value;
        }
        const { status, headers } = verdict.busy;
        if (status === 429 && throttles < THROTTLE_RETRIES) {
          const after = Number(headers.get("Retry-After"));
          const wait = after > 0 ? after * 1000 : THROTTLE_WAIT_MS * 2 ** throttles;
          throttles += 1;
          await this.pause(wait, read);
          continue;
        }
        if (status !== 429 && !retried) {
          retried = true;
          await this.pause(RETRY_WAIT_MS, read);
          continue;
        }
        const refused = refusal(verdict.busy);
        throw budget ? budget.fail(refused) : refused;
      }
    } catch (error) {
      if (!(
        error instanceof ReadFailed ||
        error instanceof ReadStopped ||
        error instanceof IncompleteList
      )) {
        budget?.stop();
      }
      throw error;
    } finally {
      if (lastAttempt) {
        budget?.endLastAttempt();
      }
    }
  }

  private async pause(asked: number, { deadline, budget }: Read): Promise<void> {
    const wait = Math.min(asked, THROTTLE_MAX_WAIT_MS);
    if (budget?.stopped.aborted || this.now().getTime() + wait >= deadline) {
      throw new ReadStopped();
    }
    await this.sleep(wait, budget?.stopped);
  }

  private async create(what: string, path: string, body: unknown): Promise<string> {
    const answer = await this.request("create upload", "POST", path, body);
    const { guid } = bodyOf<{ guid?: unknown }>(answer);
    if (typeof guid !== "string" || !guid) {
      throw new Error(`Bunny Stream created a ${what} without a guid`);
    }
    return guid;
  }

  private async request(
    operation: string,
    method: string,
    path: string,
    body?: unknown,
    onStatus: (status: number) => void = () => {},
  ): Promise<Answer> {
    const url = `${this.apiBaseUrl}/library/${encodeURIComponent(this.config.libraryId)}${path}`;
    const signal = AbortSignal.timeout(this.requestTimeoutMs);
    try {
      const response = await this.fetch(url, {
        method,
        headers: {
          AccessKey: this.config.apiKey,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal,
      });
      const { ok, status, headers } = response;
      onStatus(status);
      const text = ok ? await response.text() : await refusalText(response);
      return { operation, ok, status, headers, text };
    } catch (cause) {
      if (signal.aborted) {
        const seconds = this.requestTimeoutMs / 1000;
        throw new PassingFailure(
          `Bunny Stream did not answer in ${seconds} s: ${operation}`,
          RETRY_WAIT_MS,
        );
      }
      throw new PassingFailure(
        `Bunny Stream could not be reached for ${operation}: ${messageOf(cause)}`,
        RETRY_WAIT_MS,
        { cause },
      );
    }
  }

  private async libraryAnswer(): Promise<Answer | string> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const answer = await this.request(
          "list the library's videos",
          "GET",
          "/videos?page=1&itemsPerPage=1",
        );
        if ((answer.status !== 429 && answer.status < 500) || attempt === CHECK_TRIES) {
          return answer.status === 429 || answer.status >= 500
            ? `Bunny Stream could not be asked whether the library id and API key work: it answered ${answer.status}`
            : answer;
        }
      } catch (error) {
        if (attempt === CHECK_TRIES) {
          return `Bunny Stream could not be asked whether the library id and API key work: ${messageOf(error)}`;
        }
      }
      await this.sleep(RETRY_WAIT_MS);
    }
  }

  private async cdnStatus(url: string): Promise<number | null> {
    for (let attempt = 1; ; attempt += 1) {
      const signal = AbortSignal.timeout(this.requestTimeoutMs);
      try {
        const response = await this.fetch(url, { method: "GET", signal });
        await response.body?.cancel();
        if (response.status < 500 || attempt === CHECK_TRIES) {
          return response.status;
        }
      } catch {
        if (attempt === CHECK_TRIES) {
          return null;
        }
      }
      await this.sleep(RETRY_WAIT_MS);
    }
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

async function refusalText(response: Response): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<string>((resolve) => {
    timer = setTimeout(resolve, REFUSAL_TEXT_WAIT_MS, "");
  });
  try {
    return await Promise.race([response.text().catch(() => ""), late]);
  } finally {
    clearTimeout(timer);
  }
}

function bodyOf<T>(answer: Answer): T {
  if (!answer.ok) {
    throw refusal(answer);
  }
  let body: unknown;
  try {
    body = JSON.parse(answer.text);
  } catch {
    throw unreadable(answer);
  }
  if (typeof body !== "object" || body === null) {
    throw unreadable(answer);
  }
  return body as T;
}

function unreadable({ operation, status }: Answer): Error {
  return new Error(`Bunny Stream answered ${status} with a body that cannot be read: ${operation}`);
}

function refusal({ operation, status, headers, text }: Answer): Error {
  const reason = reasonIn(text);
  const message = `Bunny Stream answered ${status}: ${operation}${reason && `: ${reason}`}`;
  if (status !== 429 && status < 500) {
    return new Error(message);
  }
  const after = Number(headers.get("Retry-After"));
  return new PassingFailure(
    message,
    after > 0 ? Math.min(after * 1000, THROTTLE_MAX_WAIT_MS) : RETRY_WAIT_MS,
  );
}

function reasonIn(text: string): string {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return text.trim().slice(0, 200);
  }
  const { message, Message } = (body ?? {}) as { message?: unknown; Message?: unknown };
  const reason = [message, Message].find((each) => typeof each === "string");
  return typeof reason === "string" ? reason.trim() : "";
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
        durationSeconds: video.length > 0 ? video.length : null,
        ...(video.storageSize > 0 ? { size: video.storageSize } : {}),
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
