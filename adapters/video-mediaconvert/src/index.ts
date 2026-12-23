import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  CancelJobCommand,
  CreateJobCommand,
  GetJobCommand,
  GetJobTemplateCommand,
  MediaConvertClient,
  type CreateJobCommandOutput,
  type GetJobCommandOutput,
  type GetJobTemplateCommandOutput,
  type Job,
  type JobTemplate,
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
import { hlsGroupCount, jobOptions, jobSettings } from "./job-settings.js";

const MAX_PUT_BYTES = 5 * 1024 ** 3;
const REMOVES_AT_ONCE = 25;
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

export class MediaConvertVideoHost implements VideoHost {
  readonly id = "mediaconvert";
  readonly notification?: (request: VideoNotificationRequest) => Promise<VideoNotification | null>;
  private readonly client: MediaConvertClientLike;
  private readonly now: () => Date;
  private readonly cdnUrl: string;

  constructor(
    private readonly config: MediaConvertConfig,
    private readonly storage: ObjectStorage,
    deps: { client?: MediaConvertClientLike; now?: () => Date } = {},
  ) {
    this.client =
      deps.client ??
      (new MediaConvertClient({
        region: config.region,
        ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      }) as MediaConvertClientLike);
    this.now = deps.now ?? (() => new Date());
    this.cdnUrl = config.cdnUrl.replace(/\/+$/, "");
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
    const template = await this.template();
    const { Job: job } = (await this.client.send(
      new CreateJobCommand({
        ...jobOptions(template, this.config.queue),
        Role: this.config.roleArn,
        ClientRequestToken: video.assetId,
        UserMetadata: { orgId: video.orgId, assetId: video.assetId },
        Settings: jobSettings(template, {
          input: `s3://${this.config.bucket}/${storageKey}`,
          hlsDestination: `s3://${this.config.bucket}/${folder}hls/index`,
        }),
      }),
    )) as CreateJobCommandOutput;
    if (!job?.Id) {
      throw new Error(`MediaConvert returned no job id for ${storageKey}`);
    }
    return { state: "processing", key: `${storageKey}#${job.Id}` };
  }

  async status(video: HostedVideo): Promise<VideoStatus> {
    const { jobId } = parseKey(video.key);
    if (!jobId) {
      return this.uploaded(video);
    }
    const job = await this.job(jobId);
    return job
      ? jobStatus(job)
      : {
          state: "failed",
          stage: "missing",
          reason: `MediaConvert no longer has the job ${jobId}`,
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
    const { folder, jobId } = parseKey(key);
    if (jobId) {
      await this.cancel(jobId);
    }
    const objects = await this.storage.list(folder);
    for (let i = 0; i < objects.length; i += REMOVES_AT_ONCE) {
      await Promise.all(
        objects.slice(i, i + REMOVES_AT_ONCE).map((object) => this.storage.remove(object.key)),
      );
    }
  }

  async check(): Promise<void> {
    await this.template();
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

  private async job(id: string): Promise<Job | null> {
    const answer = await this.find<GetJobCommandOutput>(new GetJobCommand({ Id: id }));
    return answer?.Job ?? null;
  }

  private async cancel(id: string): Promise<void> {
    try {
      await this.client.send(new CancelJobCommand({ Id: id }));
    } catch (error) {
      const job = isNotFound(error) ? null : await this.job(id);
      if (job && !hasEnded(job)) {
        throw error;
      }
    }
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
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === "NotFoundException" || e?.$metadata?.httpStatusCode === 404;
}
