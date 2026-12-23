import { createHmac } from "node:crypto";
import {
  CancelJobCommand,
  CreateJobCommand,
  GetJobCommand,
  GetJobTemplateCommand,
  type Job,
  type JobTemplate,
} from "@aws-sdk/client-mediaconvert";
import { CONTRACT_UPLOAD, videoHostContract } from "@headless-lms/core/shared/video-host-contract";
import {
  InvalidVideoNotificationError,
  VideoUploadRefusedError,
  type HostedVideo,
  type ObjectStorage,
  type PresignDownloadInput,
  type StoredObjectInfo,
} from "@headless-lms/core/types";
import { beforeEach, describe, expect, it } from "vitest";
import { MediaConvertVideoHost, type MediaConvertConfig } from "./index.js";

const NOW = new Date("2026-12-23T10:00:00.000Z");
const STORAGE_KEY = CONTRACT_UPLOAD.storageKey;
const PREFIX = "org/org_1/video/asset_1/";
const SECRET = "token-secret";

const CONFIG: MediaConvertConfig = {
  region: "eu-west-1",
  roleArn: "arn:aws:iam::111122223333:role/MediaConvert",
  bucket: "lms",
  cdnUrl: "https://media.example.com/v",
  tokenSecret: SECRET,
};

function awsError(name: string, httpStatusCode: number): Error {
  return Object.assign(new Error(name), { name, $metadata: { httpStatusCode } });
}

class FakeMediaConvert {
  readonly commands: unknown[] = [];
  readonly jobs = new Map<string, Job>();
  readonly templates = new Map<string, JobTemplate>();
  cancelError: Error | null = null;
  private readonly tokens = new Map<string, string>();

  async send(command: unknown): Promise<unknown> {
    this.commands.push(command);
    if (command instanceof CreateJobCommand) {
      const token = command.input.ClientRequestToken!;
      const id = this.tokens.get(token) ?? `1766484000000-job00${this.jobs.size + 1}`;
      if (!this.tokens.has(token)) {
        this.tokens.set(token, id);
        this.jobs.set(id, {
          Id: id,
          Role: command.input.Role,
          Settings: command.input.Settings,
          Status: "SUBMITTED",
        });
      }
      return { Job: this.jobs.get(id) };
    }
    if (command instanceof GetJobCommand) {
      return { Job: this.job(command.input.Id!) };
    }
    if (command instanceof CancelJobCommand) {
      if (this.cancelError) {
        throw this.cancelError;
      }
      const job = this.job(command.input.Id!);
      if (job.Status !== "SUBMITTED" && job.Status !== "PROGRESSING") {
        throw awsError("ConflictException", 409);
      }
      job.Status = "CANCELED";
      return {};
    }
    if (command instanceof GetJobTemplateCommand) {
      const template = this.templates.get(command.input.Name!);
      if (!template) {
        throw awsError("NotFoundException", 404);
      }
      return { JobTemplate: template };
    }
    throw new Error("unexpected command");
  }

  sent<T>(type: abstract new (...args: never[]) => T): T[] {
    return this.commands.filter((command): command is T => command instanceof type);
  }

  private job(id: string): Job {
    const job = this.jobs.get(id);
    if (!job) {
      throw awsError("NotFoundException", 404);
    }
    return job;
  }
}

class MemoryStorage implements ObjectStorage {
  readonly uploadExpirySeconds = 300;
  readonly objects = new Set<string>();
  readonly downloads: PresignDownloadInput[] = [];
  calls = 0;

  async presignUpload(input: { key: string; contentType?: string }) {
    return {
      url: `https://lms.s3.amazonaws.com/${input.key}?signed`,
      method: "PUT" as const,
      key: input.key,
      expiresInSeconds: this.uploadExpirySeconds,
      headers: input.contentType
        ? { "Content-Type": input.contentType }
        : ({} as Record<string, string>),
    };
  }
  async presignDownload(input: PresignDownloadInput) {
    this.downloads.push(input);
    return `https://lms.s3.amazonaws.com/${input.key}?download`;
  }
  async stat(key: string): Promise<StoredObjectInfo | null> {
    this.calls += 1;
    return this.objects.has(key) ? { key, size: CONTRACT_UPLOAD.size } : null;
  }
  async list(prefix: string) {
    this.calls += 1;
    return [...this.objects]
      .filter((key) => key.startsWith(prefix))
      .map((key) => ({ key, size: 1 }));
  }
  async copy() {
    throw new Error("not used");
  }
  async publish() {
    throw new Error("not used");
  }
  publicUrl(): string {
    throw new Error("not used");
  }
  async remove(key: string) {
    this.calls += 1;
    this.objects.delete(key);
  }
}

function build(config: Partial<MediaConvertConfig> = {}) {
  const client = new FakeMediaConvert();
  const storage = new MemoryStorage();
  const host = new MediaConvertVideoHost({ ...CONFIG, ...config }, storage, {
    client,
    now: () => NOW,
  });
  return { client, storage, host };
}

function setup() {
  const { client, storage, host } = build();
  const job = (key: string) => client.jobs.get(key.split("#")[1]!)!;
  return {
    host,
    provider: {
      receiveUpload(key: string) {
        storage.objects.add(key);
      },
      finishProcessing(key: string, durationSeconds: number | null) {
        job(key).Status = "COMPLETE";
        job(key).OutputGroupDetails = [
          {
            OutputDetails: [
              durationSeconds === null ? {} : { DurationInMs: durationSeconds * 1000 },
            ],
          },
        ];
      },
      failProcessing(key: string, reason: string) {
        Object.assign(job(key), { Status: "ERROR", ErrorCode: 1010, ErrorMessage: reason });
      },
      calls: () => client.commands.length + storage.calls,
    },
    expects: { delivery: "hls" as const, processes: true, downloadable: true, replacesKey: true },
  };
}

function video(key: string): HostedVideo {
  return { orgId: "org_1", assetId: "asset_1", key };
}

function template(groupTypes: ("HLS_GROUP_SETTINGS" | "FILE_GROUP_SETTINGS")[]): JobTemplate {
  return {
    Name: "lms",
    Queue: "arn:aws:mediaconvert:eu-west-1:111122223333:queues/template",
    Priority: 5,
    AccelerationSettings: { Mode: "PREFERRED" },
    Settings: {
      TimecodeConfig: { Source: "EMBEDDED" },
      Inputs: [{ VideoSelector: { ColorSpace: "REC_709" } }],
      OutputGroups: groupTypes.map((Type) =>
        Type === "HLS_GROUP_SETTINGS"
          ? {
              Name: "hls",
              OutputGroupSettings: {
                Type,
                HlsGroupSettings: { SegmentLength: 4, Destination: "s3://elsewhere/out" },
              },
              Outputs: [{ NameModifier: "_only", VideoDescription: { Height: 360 } }],
            }
          : {
              Name: "file",
              OutputGroupSettings: {
                Type,
                FileGroupSettings: { Destination: "s3://elsewhere/file" },
              },
              Outputs: [{ NameModifier: "_file" }],
            },
      ),
    },
  };
}

describe("VideoHost contract", () => {
  for (const c of videoHostContract(setup)) {
    it(c.name, c.run);
  }
});

describe("MediaConvertVideoHost", () => {
  let ctx: ReturnType<typeof build>;
  beforeEach(() => {
    ctx = build();
  });

  async function started(context = ctx): Promise<string> {
    context.storage.objects.add(STORAGE_KEY);
    const answer = await context.host.uploaded(video(STORAGE_KEY));
    if (answer.state !== "processing" || !answer.key) {
      throw new Error("no job started");
    }
    return answer.key;
  }

  function jobOf(key: string): Job {
    return ctx.client.jobs.get(key.split("#")[1]!)!;
  }

  it("has the host id mediaconvert", () => {
    expect(ctx.host.id).toBe("mediaconvert");
  });

  it("createUpload refuses a file over 5 GiB", async () => {
    await expect(
      ctx.host.createUpload({ ...CONTRACT_UPLOAD, size: 5368709121 }),
    ).rejects.toBeInstanceOf(VideoUploadRefusedError);
    await expect(
      ctx.host.createUpload({ ...CONTRACT_UPLOAD, size: 5368709120 }),
    ).resolves.toBeDefined();
  });

  it("createUpload presigns a PUT to the storage key", async () => {
    expect(await ctx.host.createUpload(CONTRACT_UPLOAD)).toEqual({
      key: STORAGE_KEY,
      upload: {
        protocol: "put",
        url: `https://lms.s3.amazonaws.com/${STORAGE_KEY}?signed`,
        headers: { "Content-Type": "video/mp4" },
        expiresInSeconds: 300,
      },
    });
  });

  it("uploaded answers awaiting-upload for a missing object", async () => {
    expect(await ctx.host.uploaded(video(STORAGE_KEY))).toEqual({ state: "awaiting-upload" });
    expect(ctx.client.commands).toEqual([]);
  });

  it("uploaded starts one job for the object", async () => {
    const key = await started();
    const [command, ...others] = ctx.client.sent(CreateJobCommand);
    expect(others).toEqual([]);
    expect(command!.input).toMatchObject({
      Role: CONFIG.roleArn,
      ClientRequestToken: "asset_1",
      UserMetadata: { orgId: "org_1", assetId: "asset_1" },
    });
    expect(command!.input).not.toHaveProperty("Queue");
    expect(command!.input.Settings!.Inputs).toHaveLength(1);
    expect(command!.input.Settings!.Inputs![0]!.FileInput).toBe(
      "s3://lms/org/org_1/video/asset_1/lesson-1.mp4",
    );
    const groups = command!.input.Settings!.OutputGroups!;
    expect(groups).toHaveLength(1);
    expect(groups[0]!.OutputGroupSettings).toMatchObject({
      Type: "HLS_GROUP_SETTINGS",
      HlsGroupSettings: { Destination: "s3://lms/org/org_1/video/asset_1/hls/index" },
    });
    const [jobId] = [...ctx.client.jobs.keys()];
    expect(key).toBe(`org/org_1/video/asset_1/lesson-1.mp4#${jobId}`);
  });

  it("uploaded reads the job when the key already names one", async () => {
    const key = await started();
    expect(await ctx.host.uploaded(video(key))).toEqual({ state: "processing" });
    expect(ctx.client.sent(CreateJobCommand)).toHaveLength(1);
  });

  it("sends the job to the configured queue", async () => {
    const queued = build({ queue: "lms-queue" });
    await started(queued);
    expect(queued.client.sent(CreateJobCommand)[0]!.input.Queue).toBe("lms-queue");
  });

  it("the built-in ladder is H.264 at 1080p, 720p and 480p", async () => {
    await started();
    const { Settings } = ctx.client.sent(CreateJobCommand)[0]!.input;
    const outputs = Settings!.OutputGroups![0]!.Outputs!;
    expect(outputs.map((output) => output.VideoDescription!.Height)).toEqual([1080, 720, 480]);
    expect(outputs.map((output) => output.VideoDescription!.Width)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(outputs.map((output) => output.VideoDescription!.CodecSettings!.Codec)).toEqual([
      "H_264",
      "H_264",
      "H_264",
    ]);
    expect(new Set(outputs.map((output) => output.NameModifier)).size).toBe(3);
    expect(Settings!.Inputs![0]!.VideoSelector).toEqual({ Rotate: "AUTO" });
    expect(ctx.client.sent(GetJobTemplateCommand)).toEqual([]);
  });

  it("a job template gives the settings and the adapter sets the input and the destination", async () => {
    const templated = build({ jobTemplate: "lms" });
    templated.client.templates.set("lms", template(["FILE_GROUP_SETTINGS", "HLS_GROUP_SETTINGS"]));
    await started(templated);
    expect(templated.client.sent(GetJobTemplateCommand)[0]!.input).toEqual({ Name: "lms" });
    const { input } = templated.client.sent(CreateJobCommand)[0]!;
    expect(input).toMatchObject({
      Queue: "arn:aws:mediaconvert:eu-west-1:111122223333:queues/template",
      Priority: 5,
      AccelerationSettings: { Mode: "PREFERRED" },
    });
    expect(input).not.toHaveProperty("JobTemplate");
    expect(input.Settings).toEqual({
      TimecodeConfig: { Source: "EMBEDDED" },
      Inputs: [
        {
          VideoSelector: { ColorSpace: "REC_709" },
          FileInput: "s3://lms/org/org_1/video/asset_1/lesson-1.mp4",
        },
      ],
      OutputGroups: [
        {
          Name: "file",
          OutputGroupSettings: {
            Type: "FILE_GROUP_SETTINGS",
            FileGroupSettings: { Destination: "s3://elsewhere/file" },
          },
          Outputs: [{ NameModifier: "_file" }],
        },
        {
          Name: "hls",
          OutputGroupSettings: {
            Type: "HLS_GROUP_SETTINGS",
            HlsGroupSettings: {
              SegmentLength: 4,
              Destination: "s3://lms/org/org_1/video/asset_1/hls/index",
            },
          },
          Outputs: [{ NameModifier: "_only", VideoDescription: { Height: 360 } }],
        },
      ],
    });
  });

  it("the configured queue wins over the template's", async () => {
    const templated = build({ jobTemplate: "lms", queue: "lms-queue" });
    templated.client.templates.set("lms", template(["HLS_GROUP_SETTINGS"]));
    await started(templated);
    expect(templated.client.sent(CreateJobCommand)[0]!.input.Queue).toBe("lms-queue");
  });

  it("check rejects a template that is missing or has not exactly one HLS output group", async () => {
    const { client, host } = build({ jobTemplate: "lms" });
    await expect(host.check()).rejects.toThrow(/"lms" does not exist/);
    client.templates.set("lms", template(["FILE_GROUP_SETTINGS"]));
    await expect(host.check()).rejects.toThrow(/exactly one HLS output group, it has 0/);
    client.templates.set("lms", template(["HLS_GROUP_SETTINGS", "HLS_GROUP_SETTINGS"]));
    await expect(host.check()).rejects.toThrow(/exactly one HLS output group, it has 2/);
    client.templates.set("lms", template(["HLS_GROUP_SETTINGS"]));
    await expect(host.check()).resolves.toBeUndefined();

    await expect(ctx.host.check()).resolves.toBeUndefined();
    expect(ctx.client.commands).toEqual([]);
  });

  it("maps each job status", async () => {
    const key = await started();
    const job = jobOf(key);
    expect(await ctx.host.status(video(key))).toEqual({ state: "processing" });
    Object.assign(job, { Status: "PROGRESSING", JobPercentComplete: 40 });
    expect(await ctx.host.status(video(key))).toEqual({ state: "processing", percent: 40 });
    Object.assign(job, {
      Status: "COMPLETE",
      JobPercentComplete: 100,
      OutputGroupDetails: [{ OutputDetails: [{ DurationInMs: 780000 }, { DurationInMs: 780100 }] }],
    });
    expect(await ctx.host.status(video(key))).toEqual({ state: "ready", durationSeconds: 780 });
    Object.assign(job, { Status: "ERROR", ErrorCode: 1010, ErrorMessage: "Cannot open the file" });
    expect(await ctx.host.status(video(key))).toEqual({
      state: "failed",
      stage: "processing",
      reason: "Cannot open the file",
      code: "1010",
    });
    Object.assign(job, { Status: "CANCELED", ErrorCode: undefined, ErrorMessage: undefined });
    expect(await ctx.host.status(video(key))).toEqual({
      state: "failed",
      stage: "processing",
      reason: "The MediaConvert job was canceled",
    });
  });

  it("a job MediaConvert no longer knows is missing", async () => {
    expect(await ctx.host.status(video(`${STORAGE_KEY}#1766484000000-gone00`))).toMatchObject({
      state: "failed",
      stage: "missing",
    });
  });

  it("an error other than not found is thrown", async () => {
    const key = await started();
    ctx.client.send = async () => {
      throw awsError("TooManyRequestsException", 429);
    };
    await expect(ctx.host.status(video(key))).rejects.toThrow("TooManyRequestsException");
  });

  it("playback signs an HS256 token over the HLS prefix", async () => {
    const link = await ctx.host.playback(STORAGE_KEY, { expiresInSeconds: 21600 });
    expect(link.delivery).toBe("hls");
    const match = /^https:\/\/media\.example\.com\/v\/([^/]+)\/(.+)$/.exec(link.url)!;
    expect(match[2]).toBe("org/org_1/video/asset_1/hls/index.m3u8");
    const [header, payload, signature] = match[1]!.split(".");
    const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
    expect(decode(header!)).toEqual({ alg: "HS256", typ: "JWT" });
    expect(decode(payload!)).toEqual({
      exp: NOW.getTime() / 1000 + 21600,
      p: "org/org_1/video/asset_1/hls/",
    });
    expect(signature).toBe(
      createHmac("sha256", SECRET).update(`${header}.${payload}`).digest("base64url"),
    );
    expect(
      await ctx.host.playback(`${STORAGE_KEY}#1766484000000-job001`, { expiresInSeconds: 21600 }),
    ).toEqual(link);
  });

  it("download presigns the original under the filename", async () => {
    const url = await ctx.host.download(`${STORAGE_KEY}#1766484000000-job001`, {
      expiresInSeconds: 600,
      filename: "Lesson 1.mp4",
    });
    expect(url).toBe(`https://lms.s3.amazonaws.com/${STORAGE_KEY}?download`);
    expect(ctx.storage.downloads).toEqual([
      { key: STORAGE_KEY, expiresInSeconds: 600, downloadFilename: "Lesson 1.mp4" },
    ]);
  });

  it("remove cancels a running job, then removes everything under the asset's prefix", async () => {
    const other = "org/org_1/video/asset_10/lesson-1.mp4";
    const fill = () => {
      ctx.storage.objects.add(STORAGE_KEY);
      ctx.storage.objects.add(other);
      for (let i = 0; i < 60; i += 1) {
        ctx.storage.objects.add(`${PREFIX}hls/index_1080p_${i}.ts`);
      }
    };
    const key = await started();
    fill();
    let heldAtCancel = 0;
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      if (command instanceof CancelJobCommand) {
        heldAtCancel = ctx.storage.objects.size;
      }
      return send(command);
    };
    await ctx.host.remove(key);
    expect(heldAtCancel).toBe(62);
    expect(ctx.client.sent(CancelJobCommand)[0]!.input).toEqual({ Id: key.split("#")[1] });
    expect(jobOf(key).Status).toBe("CANCELED");
    expect([...ctx.storage.objects]).toEqual([other]);

    fill();
    jobOf(key).Status = "COMPLETE";
    await ctx.host.remove(key);
    expect([...ctx.storage.objects]).toEqual([other]);
  });

  it("remove without a job sends no cancel, and a job that is gone is ignored", async () => {
    ctx.storage.objects.add(STORAGE_KEY);
    await ctx.host.remove(STORAGE_KEY);
    expect(ctx.client.commands).toEqual([]);
    expect(ctx.storage.objects.size).toBe(0);
    await ctx.host.remove(`${STORAGE_KEY}#1766484000000-gone00`);
  });

  it("remove keeps the files when a running job could not be canceled", async () => {
    const key = await started();
    ctx.client.cancelError = awsError("TooManyRequestsException", 429);
    await expect(ctx.host.remove(key)).rejects.toThrow("TooManyRequestsException");
    expect(ctx.storage.objects.has(STORAGE_KEY)).toBe(true);
  });

  it("refuses a key outside an asset's folder", async () => {
    await expect(ctx.host.remove("org/org_1/")).rejects.toThrow(/not a video key/);
    await expect(ctx.host.playback("lesson-1.mp4", { expiresInSeconds: 60 })).rejects.toThrow(
      /not a video key/,
    );
  });

  describe("notification", () => {
    const EVENT = {
      version: "0",
      id: "1234abcd-12ab-34cd-56ef-1234567890ab",
      "detail-type": "MediaConvert Job State Change",
      source: "aws.mediaconvert",
      account: "111122223333",
      time: "2018-01-07T23:35:20Z",
      region: "eu-west-1",
      resources: ["arn:aws:mediaconvert:eu-west-1:111122223333:jobs/1515368087458-qnoxtd"],
      detail: {
        timestamp: 1515368120764,
        accountId: "111122223333",
        queue: "arn:aws:mediaconvert:eu-west-1:111122223333:queues/Default",
        jobId: "1515368087458-qnoxtd",
        status: "ERROR",
        errorCode: 1040,
        errorMessage: "Example error message",
        userMetadata: { orgId: "org_1", assetId: "asset_1" },
      },
    };
    const { host } = build({ eventsKey: "events-key" });
    const notify = (body: unknown, headers: Record<string, string | undefined> = {}) =>
      host.notification!({
        headers: { "x-video-events-key": "events-key", ...headers },
        rawBody: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
      });

    it("names the org and the asset of a job state change", async () => {
      expect(await notify(EVENT)).toEqual({ orgId: "org_1", assetId: "asset_1" });
      expect(
        await host.notification!({
          headers: { "X-Video-Events-Key": "events-key" },
          rawBody: Buffer.from(JSON.stringify(EVENT)),
        }),
      ).toEqual({ orgId: "org_1", assetId: "asset_1" });
      expect(await notify({ ...EVENT, "detail-type": "Job Engine Version Added" })).toBeNull();
    });

    it("answers null for a job the LMS did not create", async () => {
      expect(await notify({ ...EVENT, detail: { ...EVENT.detail, userMetadata: {} } })).toBeNull();
      expect(await notify({ "detail-type": EVENT["detail-type"] })).toBeNull();
    });

    it("throws signature for a missing or wrong key", async () => {
      for (const key of [undefined, "", "events-kez", "events-key-longer"]) {
        const error = await notify(EVENT, { "x-video-events-key": key }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(InvalidVideoNotificationError);
        expect(error).toHaveProperty("reason", "signature");
      }
    });

    it("throws malformed for a body that is not a JSON object", async () => {
      for (const body of ["{", "", "null", "[]", '"text"']) {
        const error = await notify(body).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(InvalidVideoNotificationError);
        expect(error).toHaveProperty("reason", "malformed");
      }
    });

    it("is undefined without an events key", () => {
      expect(ctx.host.notification).toBeUndefined();
    });
  });

  it("has no usage", () => {
    expect((ctx.host as { usage?: unknown }).usage).toBeUndefined();
  });
});
