import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import {
  CancelJobCommand,
  CreateJobCommand,
  GetJobCommand,
  GetJobTemplateCommand,
  GetJobsQueryResultsCommand,
  MediaConvertClient,
  ProbeCommand,
  StartJobsQueryCommand,
  type CreateJobCommandOutput,
  type GetJobCommandOutput,
  type GetJobTemplateCommandOutput,
  type GetJobsQueryResultsCommandOutput,
  type Job,
  type JobTemplate,
  type ProbeCommandOutput,
  type StartJobsQueryCommandOutput,
} from "@aws-sdk/client-mediaconvert";
import {
  InvalidVideoNotificationError,
  VideoUploadRefusedError,
  type HostedVideo,
  type ObjectStorage,
  type VideoHost,
  type VideoNotification,
  type VideoNotificationRequest,
  type VideoPlayback,
  type VideoStatus,
  type VideoUploadInput,
  type VideoUploadPlan,
} from "@headless-lms/core/types";
import {
  builtInSettings,
  hlsGroupCount,
  jobOptions,
  templateSettings,
  videoSource,
  type VideoSource,
} from "./job-settings.js";

const MAX_PUT_BYTES = 5 * 1024 ** 3;
const REMOVES_AT_ONCE = 25;
const JOBS_PER_SEARCH = 20;
const SEARCH_POLL_MS = 500;
const SEARCH_LIMIT_SECONDS = 30;
const CDN_URL = /^https?:\/\/[^/?#]+\/v$/;
const EVENTS_KEY_HEADER = "x-video-events-key";
const JOB_EVENT = "MediaConvert Job State Change";

export interface MediaConvertConfig {
  region: string;
  roleArn: string;
  bucket: string;
  jobTemplate?: string;
  queue?: string;
  cdnUrl: string;
  tokenSecret: string;
  eventsKey?: string;
  endpoint?: string;
}

export interface MediaConvertClientLike {
  send(command: unknown): Promise<unknown>;
}

interface RefusedCancel {
  id: string;
  cause: unknown;
}

export class MediaConvertVideoHost implements VideoHost {
  readonly id = "mediaconvert";
  readonly notification?: (request: VideoNotificationRequest) => Promise<VideoNotification | null>;
  private readonly client: MediaConvertClientLike;
  private readonly now: () => Date;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly cdnUrl: string;

  constructor(
    private readonly config: MediaConvertConfig,
    private readonly storage: ObjectStorage,
    deps: {
      client?: MediaConvertClientLike;
      now?: () => Date;
      wait?: (ms: number) => Promise<void>;
    } = {},
  ) {
    this.client =
      deps.client ??
      (new MediaConvertClient({
        region: config.region,
        ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      }) as MediaConvertClientLike);
    this.now = deps.now ?? (() => new Date());
    this.wait = deps.wait ?? ((ms) => setTimeout(ms));
    this.cdnUrl = config.cdnUrl.replace(/\/+$/, "");
    if (!CDN_URL.test(this.cdnUrl)) {
      throw new Error(
        `cdnUrl must be the CloudFront address followed by /v, such as https://media.example.com/v, got "${config.cdnUrl}"`,
      );
    }
    const { eventsKey } = config;
    if (eventsKey) {
      this.notification = async (request) => readNotification(request, eventsKey);
    }
  }

  async createUpload(input: VideoUploadInput): Promise<VideoUploadPlan> {
    if (input.size > MAX_PUT_BYTES) {
      throw new VideoUploadRefusedError(
        "The video is larger than 5 GiB, the most one upload takes",
      );
    }
    const { url, headers, expiresInSeconds } = await this.storage.presignUpload({
      key: input.storageKey,
      contentType: input.contentType,
    });
    return { key: input.storageKey, upload: { protocol: "put", url, headers, expiresInSeconds } };
  }

  async uploaded(video: HostedVideo): Promise<VideoStatus> {
    const { storageKey, folder, jobId } = parseKey(video.key);
    if (jobId) {
      return this.status(video);
    }
    if (!(await this.storage.stat(storageKey))) {
      return { state: "awaiting-upload" };
    }
    const [existing] = await this.jobsOf(storageKey);
    if (existing) {
      return { state: "processing", key: `${storageKey}#${existing}` };
    }
    const files = {
      input: this.fileUrl(storageKey),
      hlsDestination: this.fileUrl(`${folder}hls/index`),
    };
    const template = await this.template();
    const settings = template
      ? templateSettings(template, files)
      : builtInSettings(await this.probe(files.input), files);
    const { Job: job } = (await this.client.send(
      new CreateJobCommand({
        ...jobOptions(template, this.config.queue),
        Role: this.config.roleArn,
        ClientRequestToken: video.assetId,
        UserMetadata: { orgId: video.orgId, assetId: video.assetId },
        Settings: settings,
      }),
    )) as CreateJobCommandOutput;
    if (!job?.Id) {
      throw new Error(`MediaConvert returned no job id for ${storageKey}`);
    }
    return { state: "processing", key: `${storageKey}#${job.Id}` };
  }

  async status(video: HostedVideo): Promise<VideoStatus> {
    const { folder, jobId } = parseKey(video.key);
    if (!jobId) {
      return this.uploaded(video);
    }
    const job = await this.job(jobId);
    if (job) {
      return jobStatus(job);
    }
    return (await this.storage.stat(`${folder}hls/index.m3u8`))
      ? { state: "ready", durationSeconds: null }
      : {
          state: "failed",
          stage: "missing",
          reason: `MediaConvert no longer has the job ${jobId}, and the bucket has no stream`,
        };
  }

  async playback(key: string, input: { expiresInSeconds: number }): Promise<VideoPlayback> {
    const path = `${parseKey(key).folder}hls/`;
    const exp = Math.floor(this.now().getTime() / 1000) + input.expiresInSeconds;
    const token = signToken({ exp, p: path }, this.config.tokenSecret);
    return { url: `${this.cdnUrl}/${token}/${path}index.m3u8`, delivery: "hls" };
  }

  async download(
    key: string,
    input: { expiresInSeconds: number; filename: string },
  ): Promise<string> {
    return this.storage.presignDownload({
      key: parseKey(key).storageKey,
      expiresInSeconds: input.expiresInSeconds,
      downloadFilename: input.filename,
    });
  }

  async remove(key: string): Promise<void> {
    const { storageKey, folder, jobId } = parseKey(key);
    const [stopped] = await Promise.allSettled([this.stopJobs(storageKey, jobId)]);
    await this.removeFolder(folder);
    if (stopped.status === "rejected") {
      throw stopped.reason;
    }
    const [refused] = stopped.value;
    if (refused) {
      const ids = stopped.value.map((job) => job.id).join(", ");
      throw new Error(
        `The files of ${storageKey} were deleted, but the MediaConvert job ${ids} was still running and could not be canceled, so it may write output back to ${folder}hls/`,
        { cause: refused.cause },
      );
    }
  }

  async check(): Promise<void> {
    await this.template();
  }

  private fileUrl(key: string): string {
    return `s3://${this.config.bucket}/${key}`;
  }

  private async removeFolder(folder: string): Promise<void> {
    const objects = await this.storage.list(folder);
    for (let i = 0; i < objects.length; i += REMOVES_AT_ONCE) {
      await Promise.all(
        objects.slice(i, i + REMOVES_AT_ONCE).map((object) => this.storage.remove(object.key)),
      );
    }
  }

  private async template(): Promise<JobTemplate | null> {
    const name = this.config.jobTemplate;
    if (!name) {
      return null;
    }
    const answer = await this.find<GetJobTemplateCommandOutput>(
      new GetJobTemplateCommand({ Name: name }),
    );
    if (!answer?.JobTemplate) {
      throw new Error(
        `The MediaConvert job template "${name}" does not exist in ${this.config.region}`,
      );
    }
    const groups = hlsGroupCount(answer.JobTemplate);
    if (groups !== 1) {
      throw new Error(
        `The MediaConvert job template "${name}" must have exactly one HLS output group, it has ${groups}`,
      );
    }
    return answer.JobTemplate;
  }

  private async probe(fileUrl: string): Promise<VideoSource> {
    try {
      const { ProbeResults } = (await this.client.send(
        new ProbeCommand({ InputFiles: [{ FileUrl: fileUrl }] }),
      )) as ProbeCommandOutput;
      return videoSource(ProbeResults?.[0]?.Container);
    } catch (error) {
      if (isUnreadableFile(error)) {
        return videoSource(undefined);
      }
      throw error;
    }
  }

  private async job(id: string): Promise<Job | null> {
    const answer = await this.find<GetJobCommandOutput>(new GetJobCommand({ Id: id }));
    return answer?.Job ?? null;
  }

  private async jobsOf(storageKey: string): Promise<string[]> {
    const [, orgId, , assetId] = storageKey.split("/");
    const found: string[] = [];
    let nextToken: string | undefined;
    do {
      const page = await this.searchJobs(this.fileUrl(storageKey), nextToken);
      for (const { Id, UserMetadata } of page.Jobs ?? []) {
        if (Id && UserMetadata?.orgId === orgId && UserMetadata?.assetId === assetId) {
          found.push(Id);
        }
      }
      nextToken = page.NextToken;
    } while (nextToken);
    return found;
  }

  private async searchJobs(
    fileInput: string,
    nextToken: string | undefined,
  ): Promise<GetJobsQueryResultsCommandOutput> {
    const { Id: id } = (await this.client.send(
      new StartJobsQueryCommand({
        FilterList: [{ Key: "fileInput", Values: [fileInput] }],
        MaxResults: JOBS_PER_SEARCH,
        Order: "ASCENDING",
        ...(nextToken ? { NextToken: nextToken } : {}),
      }),
    )) as StartJobsQueryCommandOutput;
    for (let waited = 0; waited <= SEARCH_LIMIT_SECONDS * 1000; waited += SEARCH_POLL_MS) {
      const answer = (await this.client.send(
        new GetJobsQueryResultsCommand({ Id: id }),
      )) as GetJobsQueryResultsCommandOutput;
      if (answer.Status === "COMPLETE") {
        return answer;
      }
      if (answer.Status === "ERROR") {
        throw new Error(`The MediaConvert job search for ${fileInput} ended in ERROR`);
      }
      await this.wait(SEARCH_POLL_MS);
    }
    throw new Error(
      `The MediaConvert job search for ${fileInput} did not finish in ${SEARCH_LIMIT_SECONDS} seconds`,
    );
  }

  private async stopJobs(storageKey: string, jobId: string | null): Promise<RefusedCancel[]> {
    const refused: RefusedCancel[] = [];
    for (const id of jobId ? [jobId] : await this.jobsOf(storageKey)) {
      try {
        await this.client.send(new CancelJobCommand({ Id: id }));
      } catch (cause) {
        const job = isNotFound(cause) ? null : await this.job(id);
        if (job && !hasEnded(job)) {
          refused.push({ id, cause });
        }
      }
    }
    return refused;
  }

  private async find<T>(command: unknown): Promise<T | null> {
    try {
      return (await this.client.send(command)) as T;
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      throw error;
    }
  }
}

function parseKey(key: string): { storageKey: string; folder: string; jobId: string | null } {
  const [storageKey = "", jobId] = key.split("#");
  const folder = /^org\/[^/]+\/video\/[^/]+\//.exec(storageKey)?.[0];
  if (!folder) {
    throw new Error(`"${key}" is not a video key of the MediaConvert host`);
  }
  return { storageKey, folder, jobId: jobId || null };
}

function hasEnded(job: Job): boolean {
  return job.Status === "COMPLETE" || job.Status === "ERROR" || job.Status === "CANCELED";
}

function jobStatus(job: Job): VideoStatus {
  if (job.Status === "COMPLETE") {
    const duration = job.OutputGroupDetails?.flatMap((group) => group.OutputDetails ?? []).find(
      (output) => typeof output.DurationInMs === "number",
    )?.DurationInMs;
    return { state: "ready", durationSeconds: duration === undefined ? null : duration / 1000 };
  }
  if (job.Status === "ERROR" || job.Status === "CANCELED") {
    return {
      state: "failed",
      stage: "processing",
      reason:
        job.ErrorMessage ||
        (job.Status === "CANCELED"
          ? "The MediaConvert job was canceled"
          : "MediaConvert could not encode the video"),
      ...(typeof job.ErrorCode === "number" ? { code: String(job.ErrorCode) } : {}),
    };
  }
  return {
    state: "processing",
    ...(typeof job.JobPercentComplete === "number" ? { percent: job.JobPercentComplete } : {}),
  };
}

function signToken(payload: { exp: number; p: string }, secret: string): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}`;
  return `${signed}.${createHmac("sha256", secret).update(signed).digest("base64url")}`;
}

function readNotification(
  request: VideoNotificationRequest,
  eventsKey: string,
): VideoNotification | null {
  const given = Object.entries(request.headers).find(
    ([name]) => name.toLowerCase() === EVENTS_KEY_HEADER,
  )?.[1];
  if (!given || !timingSafeEqual(sha256(given), sha256(eventsKey))) {
    throw new InvalidVideoNotificationError("signature");
  }
  const event = parseObject(request.rawBody);
  if (event["detail-type"] !== JOB_EVENT) {
    return null;
  }
  const { userMetadata } = (event.detail ?? {}) as {
    userMetadata?: { orgId?: unknown; assetId?: unknown };
  };
  const { orgId, assetId } = userMetadata ?? {};
  return typeof orgId === "string" && typeof assetId === "string" ? { orgId, assetId } : null;
}

function parseObject(body: Buffer): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    throw new InvalidVideoNotificationError("malformed");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InvalidVideoNotificationError("malformed");
  }
  return value as Record<string, unknown>;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function isNotFound(error: unknown): boolean {
  return isAwsError(error, "NotFoundException", 404);
}

function isUnreadableFile(error: unknown): boolean {
  return isAwsError(error, "UnprocessableEntityException", 422);
}

function isAwsError(error: unknown, name: string, httpStatusCode: number): boolean {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === name || e?.$metadata?.httpStatusCode === httpStatusCode;
}
