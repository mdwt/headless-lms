import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  CancelJobCommand,
  CreateJobCommand,
  GetJobCommand,
  GetJobTemplateCommand,
  ListJobsCommand,
  MediaConvertClient,
  ProbeCommand,
  type CreateJobCommandOutput,
  type GetJobCommandOutput,
  type GetJobTemplateCommandOutput,
  type Job,
  type JobSettings,
  type JobTemplate,
  type ListJobsCommandOutput,
  type ProbeCommandOutput,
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
  lookupQueue,
  templateSettings,
  tooSmallToEncode,
  videoSource,
  type VideoSource,
} from "./job-settings.js";

const MAX_PUT_BYTES = 5 * 1024 ** 3;
const REMOVES_AT_ONCE = 25;
const JOBS_PER_PAGE = 20;
const LOOKUP_PAGES = 5;
const TIMEOUT_MS = 10_000;
const CONNECTION_TIMEOUT_MS = 5_000;
const MIN_TOKEN_SECRET_BYTES = 32;
const CDN_URL = /^https?:\/\/[^/?#]+\/v$/;
const NO_VIDEO_FOLDER = "org/startup-check/video/startup-check/";
const EVENTS_KEY_HEADER = "x-video-events-key";
const JOB_EVENT = "MediaConvert Job State Change";
const STREAM_READY: VideoStatus = { state: "ready", durationSeconds: null };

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
  credentials?: { accessKeyId: string; secretAccessKey: string; sessionToken?: string };
}

export interface MediaConvertClientLike {
  send(command: unknown, options?: { abortSignal?: AbortSignal }): Promise<unknown>;
}

interface LeftJob {
  id: string;
  cancelError: unknown;
  readError?: unknown;
}

interface StoppedJobs {
  left: LeftJob[];
  ruledOut: boolean;
  lookupError?: unknown;
}

export class MediaConvertVideoHost implements VideoHost {
  readonly id = "mediaconvert";
  readonly notification?: (request: VideoNotificationRequest) => Promise<VideoNotification | null>;
  private readonly client: MediaConvertClientLike;
  private readonly now: () => Date;
  private readonly timeoutMs: number;
  private readonly cdnUrl: string;

  constructor(
    private readonly config: MediaConvertConfig,
    private readonly storage: ObjectStorage,
    deps: {
      client?: MediaConvertClientLike;
      now?: () => Date;
      timeoutMs?: number;
    } = {},
  ) {
    if (Buffer.byteLength(config.tokenSecret) < MIN_TOKEN_SECRET_BYTES) {
      throw new Error(
        `MediaConvert tokenSecret must be at least ${MIN_TOKEN_SECRET_BYTES} bytes, the same value as in the KeyValueStore`,
      );
    }
    for (const [option, value] of Object.entries(config.credentials ?? {})) {
      if (value !== undefined && !/^[\x21-\x7e]+$/.test(value)) {
        throw new Error(
          `MediaConvert credentials.${option} must not be empty or hold whitespace, control or non-ASCII characters`,
        );
      }
    }
    this.timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
    this.client =
      deps.client ??
      (new MediaConvertClient({
        region: config.region,
        ...(config.endpoint ? { endpoint: config.endpoint } : {}),
        ...(config.credentials ? { credentials: config.credentials } : {}),
        requestHandler: {
          connectionTimeout: CONNECTION_TIMEOUT_MS,
          requestTimeout: this.timeoutMs,
          socketTimeout: this.timeoutMs,
          throwOnRequestTimeout: true,
        },
      }) as MediaConvertClientLike);
    this.now = deps.now ?? (() => new Date());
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
    if (await this.hasStream(folder)) {
      return STREAM_READY;
    }
    const template = await this.template();
    const queue = lookupQueue(template, this.config.queue);
    for await (const id of this.runningJobs(storageKey, queue)) {
      return { state: "processing", key: `${storageKey}#${id}` };
    }
    if (await this.hasStream(folder)) {
      return STREAM_READY;
    }
    const files = {
      input: this.fileUrl(storageKey),
      hlsDestination: this.fileUrl(`${folder}hls/index`),
    };
    let settings: JobSettings;
    if (template) {
      settings = templateSettings(template, files);
    } else {
      const source = await this.probe(files.input);
      const reason = tooSmallToEncode(source);
      if (reason) {
        return { state: "failed", stage: "processing", reason };
      }
      settings = builtInSettings(source, files);
    }
    const { Job: job } = await this.send<CreateJobCommandOutput>(
      "CreateJob",
      new CreateJobCommand({
        ...jobOptions(template, this.config.queue),
        Role: this.config.roleArn,
        ClientRequestToken: video.assetId,
        UserMetadata: { orgId: video.orgId, assetId: video.assetId },
        Settings: settings,
      }),
    );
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
    return (await this.hasStream(folder))
      ? STREAM_READY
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
    const stopped = await this.stopJobs(storageKey, jobId);
    const output = `${folder}hls/`;
    try {
      await this.removeFolder(folder);
    } catch (cause) {
      const leftBehind = describeLeft(stopped, output);
      const also = leftBehind ? `. Also, ${leftBehind.text}` : "";
      throw new Error(
        `The files of ${storageKey} could not all be deleted: ${messageOf(cause)}${also}`,
        { cause },
      );
    }
    const leftBehind = describeLeft(stopped, output);
    if (leftBehind) {
      throw new Error(`The files of ${storageKey} were deleted, but ${leftBehind.text}`, {
        cause: leftBehind.cause,
      });
    }
  }

  async check(): Promise<void> {
    await this.template();
    try {
      await this.send("ListJobs", new ListJobsCommand({ MaxResults: 1 }), { handles: isRefused });
    } catch (cause) {
      if (!isRefused(cause)) {
        throw cause;
      }
      throw new Error("The API's AWS credentials may not call mediaconvert:ListJobs", { cause });
    }
    await this.checkBucket();
  }

  private async checkBucket(): Promise<void> {
    const { bucket } = this.config;
    try {
      await this.hasStream(NO_VIDEO_FOLDER);
    } catch (cause) {
      throw new Error(
        isRefused(cause)
          ? `The storage adapter's AWS credentials may not look for a file in the bucket ${bucket}: they need s3:ListBucket on arn:aws:s3:::${bucket}, and s3:GetObject on its objects`
          : `The storage bucket ${bucket} could not be read: ${messageOf(cause)}`,
        { cause },
      );
    }
  }

  private async hasStream(folder: string): Promise<boolean> {
    return (await this.storage.stat(`${folder}hls/index.m3u8`)) !== null;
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
      "GetJobTemplate",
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
      const { ProbeResults } = await this.send<ProbeCommandOutput>(
        "Probe",
        new ProbeCommand({ InputFiles: [{ FileUrl: fileUrl }] }),
        { handles: isUnreadableFile },
      );
      return videoSource(ProbeResults?.[0]?.Container);
    } catch (error) {
      if (isUnreadableFile(error)) {
        return videoSource(undefined);
      }
      throw error;
    }
  }

  private async job(id: string): Promise<Job | null> {
    const answer = await this.find<GetJobCommandOutput>("GetJob", new GetJobCommand({ Id: id }));
    return answer?.Job ?? null;
  }

  private async *runningJobs(
    storageKey: string,
    queue: string | undefined,
  ): AsyncGenerator<string, { readAll: boolean }> {
    const [, orgId, , assetId] = storageKey.split("/");
    const signal = AbortSignal.timeout(this.timeoutMs);
    let answered = false;
    let readAll = true;
    const deadline = this.now().getTime() + this.timeoutMs;
    for (const status of ["SUBMITTED", "PROGRESSING"] as const) {
      let nextToken: string | undefined;
      for (let page = 0; page < LOOKUP_PAGES; page += 1) {
        if (this.now().getTime() >= deadline) {
          return { readAll: false };
        }
        let answer: ListJobsCommandOutput;
        try {
          answer = await this.send<ListJobsCommandOutput>(
            "ListJobs",
            new ListJobsCommand({
              Status: status,
              Order: "DESCENDING",
              MaxResults: JOBS_PER_PAGE,
              ...(queue ? { Queue: queue } : {}),
              ...(nextToken ? { NextToken: nextToken } : {}),
            }),
            { abortSignal: signal },
          );
        } catch (error) {
          if (answered && signal.aborted) {
            return { readAll: false };
          }
          throw error;
        }
        answered = true;
        for (const { Id, UserMetadata } of answer.Jobs ?? []) {
          if (Id && UserMetadata?.orgId === orgId && UserMetadata?.assetId === assetId) {
            yield Id;
          }
        }
        nextToken = answer.NextToken;
        if (!nextToken) {
          break;
        }
      }
      if (nextToken) {
        readAll = false;
      }
    }
    return { readAll };
  }

  private async stopJobs(storageKey: string, jobId: string | null): Promise<StoppedJobs> {
    const cancels = new Map<string, unknown>();
    const [lookup] = await Promise.allSettled([
      jobId
        ? this.cancel(jobId, cancels).then(() => ({ readAll: true }))
        : this.cancelRunning(storageKey, cancels),
    ]);
    const left: LeftJob[] = [];
    for (const [id, cancelError] of cancels) {
      try {
        const job = await this.job(id);
        if (job && !hasEnded(job)) {
          left.push({ id, cancelError });
        }
      } catch (readError) {
        left.push({ id, cancelError, readError });
      }
    }
    return lookup.status === "rejected"
      ? { left, ruledOut: false, lookupError: lookup.reason }
      : { left, ruledOut: lookup.value.readAll || cancels.size > 0 };
  }

  private async cancelRunning(
    storageKey: string,
    cancels: Map<string, unknown>,
  ): Promise<{ readAll: boolean }> {
    const queue = await this.template().then(
      (template) => lookupQueue(template, this.config.queue),
      () => undefined,
    );
    const jobs = this.runningJobs(storageKey, queue);
    const ids = new Set<string>();
    try {
      let next = await jobs.next();
      while (!next.done) {
        ids.add(next.value);
        next = await jobs.next();
      }
      return next.value;
    } finally {
      for (const id of ids) {
        await this.cancel(id, cancels);
      }
    }
  }

  private async cancel(id: string, cancels: Map<string, unknown>): Promise<void> {
    try {
      await this.send("CancelJob", new CancelJobCommand({ Id: id }), { handles: isConflict });
      cancels.set(id, undefined);
    } catch (cause) {
      cancels.set(id, cause);
    }
  }

  private async send<T>(
    operation: string,
    command: unknown,
    {
      abortSignal,
      handles,
    }: { abortSignal?: AbortSignal; handles?: (error: unknown) => boolean } = {},
  ): Promise<T> {
    try {
      return (await (abortSignal
        ? this.client.send(command, { abortSignal })
        : this.client.send(command))) as T;
    } catch (cause) {
      if (abortSignal?.aborted || (cause as Error | undefined)?.name === "TimeoutError") {
        throw new Error(`MediaConvert timed out: ${operation}`, { cause });
      }
      if (isThrottled(cause)) {
        throw new Error(`MediaConvert's request rate was exceeded: ${operation}`, { cause });
      }
      if (handles?.(cause)) {
        throw cause;
      }
      const status = statusOf(cause);
      if (status === undefined) {
        throw new Error(`MediaConvert could not be reached for ${operation}: ${messageOf(cause)}`, {
          cause,
        });
      }
      if (status >= 400) {
        throw new Error(`MediaConvert refused ${operation}: ${messageOf(cause)}`, { cause });
      }
      throw cause;
    }
  }

  private async find<T>(operation: string, command: unknown): Promise<T | null> {
    try {
      return await this.send<T>(operation, command, { handles: isNotFound });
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

function describeLeft(
  { left, ruledOut, lookupError }: StoppedJobs,
  output: string,
): { text: string; cause?: unknown } | null {
  const ids = left.map(({ id }) => id).join(", ");
  const reasons = reasonsOf(left);
  if (lookupError !== undefined) {
    const found = ids
      ? `The lookup had found the job ${ids}, which may still be running${reasons && ` (${reasons})`}. `
      : "";
    return {
      text: `the lookup of its MediaConvert job failed, so a running job could not be ruled out, and it may write output back to ${output}. ${found}${messageOf(lookupError)}`,
      cause: lookupError,
    };
  }
  const unread = left.find(({ readError }) => readError !== undefined);
  if (unread) {
    return {
      text: `the MediaConvert job ${ids} may still be running and may write output back to ${output}. ${reasons}`,
      cause: unread.readError,
    };
  }
  if (ids) {
    return {
      text: `the MediaConvert job ${ids} is still running, so it may write output back to ${output}${reasons && `. ${reasons}`}`,
      cause: left.find(({ cancelError }) => cancelError !== undefined)?.cancelError,
    };
  }
  return ruledOut
    ? null
    : {
        text: `the lookup of its MediaConvert job ended before it had read every job, so a running job could not be ruled out, and it may write output back to ${output}`,
      };
}

function reasonsOf(left: LeftJob[]): string {
  const jobsOf = new Map<string, Set<string>>();
  for (const { id, cancelError, readError } of left) {
    for (const error of [isConflict(cancelError) ? undefined : cancelError, readError]) {
      if (error !== undefined) {
        const reason = messageOf(error);
        jobsOf.set(reason, (jobsOf.get(reason) ?? new Set()).add(id));
      }
    }
  }
  return [...jobsOf]
    .map(([reason, ids]) => (left.length > 1 ? `${[...ids].join(", ")}: ${reason}` : reason))
    .join(" | ");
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

function isConflict(error: unknown): boolean {
  return isAwsError(error, "ConflictException", 409);
}

function isRefused(error: unknown): boolean {
  return isAwsError(error, "ForbiddenException", 403);
}

function isThrottled(error: unknown): boolean {
  return isAwsError(error, "TooManyRequestsException", 429);
}

function isUnreadableFile(error: unknown): boolean {
  return isAwsError(error, "UnprocessableEntityException", 422);
}

function statusOf(error: unknown): number | undefined {
  return (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
}

function messageOf(error: unknown): string {
  const messages = new Set(messagesIn(error, new Set()));
  return [...messages].join("; ") || (error instanceof Error ? error.name : String(error));
}

function messagesIn(error: unknown, seen: Set<unknown>): string[] {
  if (typeof error === "string") {
    return error ? [error] : [];
  }
  if (!(error instanceof Error) || seen.has(error)) {
    return [];
  }
  seen.add(error);
  const inner =
    error instanceof AggregateError ? error.errors.flatMap((each) => messagesIn(each, seen)) : [];
  if (inner.length > 0) {
    return inner;
  }
  return error.message ? [error.message] : messagesIn(error.cause, seen);
}

function isAwsError(error: unknown, name: string, httpStatusCode: number): boolean {
  return (error as Error | undefined)?.name === name || statusOf(error) === httpStatusCode;
}
