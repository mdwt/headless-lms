import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { inspect } from "node:util";
import {
  CancelJobCommand,
  CreateJobCommand,
  GetJobCommand,
  GetJobTemplateCommand,
  ListJobsCommand,
  ProbeCommand,
  type Container,
  type Job,
  type JobTemplate,
  type Output,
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaConvertVideoHost, type MediaConvertConfig } from "./index.js";

const NOW = new Date("2026-12-23T10:00:00.000Z");
const STORAGE_KEY = CONTRACT_UPLOAD.storageKey;
const PREFIX = "org/org_1/video/asset_1/";
const SECRET = "token-secret-of-at-least-32-bytes";
const TOKEN_LIFETIME_MS = 60_000;
const BURST = 100;
const REQUESTS_A_SECOND = new Map<unknown, number>([
  [ListJobsCommand, 2],
  [GetJobCommand, 2],
  [CancelJobCommand, 2],
  [GetJobTemplateCommand, 2],
  [CreateJobCommand, 5],
  [ProbeCommand, 5],
]);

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

function throttled(): Error {
  return Object.assign(awsError("TooManyRequestsException", 429), {
    message:
      "Too many requests have been sent in too short of a time. The service limits the rate at which it will accept requests.",
  });
}

function refusedRequest(): Error {
  return Object.assign(awsError("BadRequestException", 400), {
    message:
      "The service can't process your request because of a problem in the request. Please check your request form and syntax.",
  });
}

function fitsH264({ VideoDescription }: Output): boolean {
  const { Width, Height } = VideoDescription ?? {};
  if (Width === undefined || Height === undefined) {
    return true;
  }
  return (
    Math.min(Width, Height) >= 32 &&
    Math.min(Width, Height) <= 2160 &&
    Math.max(Width, Height) <= 4096
  );
}

function source(
  video: { Width?: number; Height?: number; Rotation?: number } | null,
  { audio = true, format = "mp4" }: { audio?: boolean; format?: Container["Format"] } = {},
): Container {
  return {
    Format: format,
    Tracks: [
      ...(video ? [{ Index: 1, TrackType: "video" as const, VideoProperties: video }] : []),
      ...(audio ? [{ Index: 2, TrackType: "audio" as const }] : []),
    ],
  };
}

function queueArn(queue: string): string {
  return queue.startsWith("arn:")
    ? queue
    : `arn:aws:mediaconvert:eu-west-1:111122223333:queues/${queue}`;
}

class FakeMediaConvert {
  readonly commands: unknown[] = [];
  readonly jobs = new Map<string, Job>();
  readonly templates = new Map<string, JobTemplate>();
  readonly throttles = new Set<unknown>();
  readonly refusals = new Map<unknown, Error>();
  listError: Error | null = null;
  cancelStops = true;
  probed: Container | Error | undefined = source({ Width: 1920, Height: 1080 });
  private readonly tokens = new Map<string, { id: string; at: number }>();
  private readonly allowances = new Map<unknown, { left: number; at: number }>();

  constructor(private readonly clock: { now: Date }) {}

  async send(command: unknown, _options?: { abortSignal?: AbortSignal }): Promise<unknown> {
    this.commands.push(command);
    const operation = (command as object).constructor;
    this.spend(operation);
    if (this.refusals.has(operation)) {
      throw this.refusals.get(operation);
    }
    if (command instanceof CreateJobCommand) {
      const token = command.input.ClientRequestToken!;
      if (token.length > 64) {
        throw awsError("BadRequestException", 400);
      }
      const outputs = command.input.Settings!.OutputGroups!.flatMap(({ Outputs }) => Outputs ?? []);
      if (!outputs.every(fitsH264)) {
        throw refusedRequest();
      }
      const at = this.clock.now.getTime();
      const used = this.tokens.get(token);
      if (used && at - used.at < TOKEN_LIFETIME_MS) {
        return { Job: this.jobs.get(used.id) };
      }
      const id = `1766484000000-job00${this.jobs.size + 1}`;
      this.tokens.set(token, { id, at });
      this.jobs.set(id, {
        Id: id,
        Role: command.input.Role,
        Settings: command.input.Settings,
        UserMetadata: command.input.UserMetadata,
        Queue: queueArn(command.input.Queue ?? "Default"),
        Status: "SUBMITTED",
      });
      return { Job: this.jobs.get(id) };
    }
    if (command instanceof ListJobsCommand) {
      if (this.listError) {
        throw this.listError;
      }
      const { Status, Queue, Order, MaxResults = 20, NextToken } = command.input;
      if (MaxResults < 1 || MaxResults > 20) {
        throw awsError("BadRequestException", 400);
      }
      const matches = [...this.jobs.values()].filter(
        (job) =>
          (!Status || job.Status === Status) && (!Queue || job.Queue!.endsWith(`:queues/${Queue}`)),
      );
      if (Order !== "ASCENDING") {
        matches.reverse();
      }
      const from = Number(NextToken ?? 0);
      const end = from + MaxResults;
      return {
        Jobs: matches.slice(from, end),
        ...(end < matches.length ? { NextToken: String(end) } : {}),
      };
    }
    if (command instanceof ProbeCommand) {
      if (this.probed instanceof Error) {
        throw this.probed;
      }
      return { ProbeResults: [{ Container: this.probed }] };
    }
    if (command instanceof GetJobCommand) {
      return { Job: this.job(command.input.Id!) };
    }
    if (command instanceof CancelJobCommand) {
      const job = this.job(command.input.Id!);
      if (job.Status !== "SUBMITTED") {
        throw awsError("ConflictException", 409);
      }
      if (this.cancelStops) {
        job.Status = "CANCELED";
      }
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

  private spend(operation: unknown): void {
    const at = this.clock.now.getTime();
    const last = this.allowances.get(operation) ?? { left: BURST, at };
    const earned = ((at - last.at) / 1000) * REQUESTS_A_SECOND.get(operation)!;
    const left = Math.min(BURST, last.left + earned) - 1;
    if (left < 0 || this.throttles.has(operation)) {
      throw throttled();
    }
    this.allowances.set(operation, { left, at });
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
  async readStart(): Promise<Uint8Array> {
    throw new Error("not used");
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

function build(config: Partial<MediaConvertConfig> = {}, timeoutMs?: number) {
  const clock = { now: NOW };
  const client = new FakeMediaConvert(clock);
  const storage = new MemoryStorage();
  const host = new MediaConvertVideoHost({ ...CONFIG, ...config }, storage, {
    client,
    now: () => clock.now,
    timeoutMs,
  });
  return { client, storage, host, clock };
}

function writeHls(storage: MemoryStorage) {
  for (const name of ["index.m3u8", "index_1080p.m3u8", "index_1080p_00001.ts"]) {
    storage.objects.add(`${PREFIX}hls/${name}`);
  }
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
        writeHls(storage);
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
      holds(key: string) {
        const folder = /^org\/[^/]+\/video\/[^/]+\//.exec(key)![0];
        const running = [...client.jobs.values()].some(
          (each) =>
            each.Settings!.Inputs![0]!.FileInput!.startsWith(`s3://lms/${folder}`) &&
            (each.Status === "SUBMITTED" || each.Status === "PROGRESSING"),
        );
        return running || [...storage.objects].some((object) => object.startsWith(folder));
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

  it("refuses a cdnUrl the token function does not serve", () => {
    for (const cdnUrl of [
      "https://media.example.com",
      "https://media.example.com/",
      "https://media.example.com/video",
      "https://media.example.com/media/v",
      "media.example.com/v",
      "",
    ]) {
      expect(() => build({ cdnUrl }), cdnUrl).toThrow(/cdnUrl/);
    }
    expect(() => build({ cdnUrl: "https://media.example.com/v/" })).not.toThrow();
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

  async function outputsFor(probed: Container | Error | undefined) {
    const context = build();
    context.client.probed = probed;
    await started(context);
    const { Settings } = context.client.sent(CreateJobCommand)[0]!.input;
    const outputs = Settings!.OutputGroups![0]!.Outputs!;
    return {
      input: Settings!.Inputs![0]!,
      outputs,
      sizes: outputs.map(({ VideoDescription }) => [
        VideoDescription!.Width,
        VideoDescription!.Height,
      ]),
    };
  }

  it("the built-in ladder is H.264 at 1080p, 720p and 480p with even widths", async () => {
    await started();
    expect(ctx.client.sent(ProbeCommand)[0]!.input).toEqual({
      InputFiles: [{ FileUrl: `s3://lms/${STORAGE_KEY}` }],
    });
    const { input, outputs, sizes } = await outputsFor(source({ Width: 1920, Height: 1080 }));
    expect(sizes).toEqual([
      [1920, 1080],
      [1280, 720],
      [854, 480],
    ]);
    expect(outputs.map((output) => output.VideoDescription!.CodecSettings!.Codec)).toEqual([
      "H_264",
      "H_264",
      "H_264",
    ]);
    expect(new Set(outputs.map((output) => output.NameModifier)).size).toBe(3);
    expect(outputs.map((output) => output.AudioDescriptions!.length)).toEqual([1, 1, 1]);
    expect(input.AudioSelectors).toEqual({ "Audio Selector 1": { DefaultSelection: "DEFAULT" } });
    expect(input.VideoSelector).toEqual({ Rotate: "AUTO" });
    expect(ctx.client.sent(GetJobTemplateCommand)).toEqual([]);
  });

  it("MediaConvert chooses the GOP of every built-in output", async () => {
    const { outputs } = await outputsFor(source({ Width: 1920, Height: 1080 }));
    for (const output of outputs) {
      const settings = output.VideoDescription!.CodecSettings!.H264Settings!;
      expect(settings.GopSizeUnits).toBe("AUTO");
      expect(settings).not.toHaveProperty("GopSize");
      expect(settings).not.toHaveProperty("GopClosedCadence");
    }
  });

  it("puts the source's size at the top, then the steps below its shorter side", async () => {
    const ladders: [[number, number], [number, number][]][] = [
      [
        [1920, 1080],
        [
          [1920, 1080],
          [1280, 720],
          [854, 480],
        ],
      ],
      [
        [1920, 1040],
        [
          [1920, 1040],
          [1330, 720],
          [886, 480],
        ],
      ],
      [
        [1080, 1920],
        [
          [1080, 1920],
          [720, 1280],
          [480, 854],
        ],
      ],
      [
        [1280, 720],
        [
          [1280, 720],
          [854, 480],
        ],
      ],
      [[854, 480], [[854, 480]]],
      [[640, 360], [[640, 360]]],
      [
        [3840, 2160],
        [
          [1920, 1080],
          [1280, 720],
          [854, 480],
        ],
      ],
      [[853, 480], [[852, 480]]],
      [[853, 481], [[852, 480]]],
      [
        [1919, 1079],
        [
          [1918, 1078],
          [1280, 720],
          [854, 480],
        ],
      ],
    ];
    for (const [[Width, Height], expected] of ladders) {
      const { sizes, outputs } = await outputsFor(source({ Width, Height }));
      expect(sizes, `${Width}x${Height}`).toEqual(expected);
      expect(new Set(outputs.map(({ NameModifier }) => NameModifier)).size).toBe(expected.length);
    }
  });

  it("keeps the longer side within H.264's 4096", async () => {
    const ladders: [[number, number], [number, number][]][] = [
      [
        [5760, 1080],
        [
          [4096, 768],
          [3840, 720],
          [2560, 480],
        ],
      ],
      [
        [1080, 4800],
        [
          [920, 4096],
          [720, 3200],
          [480, 2134],
        ],
      ],
      [
        [7680, 4320],
        [
          [1920, 1080],
          [1280, 720],
          [854, 480],
        ],
      ],
      [[7200, 720], [[4096, 408]]],
      [
        [4096, 1080],
        [
          [4096, 1080],
          [2730, 720],
          [1820, 480],
        ],
      ],
    ];
    for (const [[Width, Height], expected] of ladders) {
      const { sizes } = await outputsFor(source({ Width, Height }));
      expect(sizes, `${Width}x${Height}`).toEqual(expected);
    }
    const turned = await outputsFor(source({ Width: 4800, Height: 1080, Rotation: 90 }));
    expect(turned.sizes[0]).toEqual([920, 4096]);
  });

  it("answers a source too small or too narrow to encode as failed, without a job", async () => {
    for (const [Width, Height] of [
      [30, 30],
      [5000, 30],
      [30, 5000],
      [8000, 60],
    ] as const) {
      const context = build();
      context.client.probed = source({ Width, Height });
      context.storage.objects.add(STORAGE_KEY);
      expect(await context.host.uploaded(video(STORAGE_KEY))).toEqual({
        state: "failed",
        stage: "processing",
        reason: `The video is ${Width}x${Height} pixels, which is too small or too narrow to encode. Each side needs at least 32 pixels, also after a side over 4096 is scaled down to it.`,
      });
      expect(context.client.sent(CreateJobCommand)).toEqual([]);
    }
  });

  it("encodes a narrow source whose sides reach the smallest size", async () => {
    expect((await outputsFor(source({ Width: 4096, Height: 40 }))).sizes).toEqual([[4096, 40]]);
    expect((await outputsFor(source({ Width: 33, Height: 32 }))).sizes).toEqual([[32, 32]]);
    expect((await outputsFor(source({ Width: 8192, Height: 64 }))).sizes).toEqual([[4096, 32]]);
  });

  it("every rendition of every size stays within its limits", async () => {
    const shorts = [16, 31, 32, 33, 40, 64, 90, 130];
    for (let short = 200; short <= 4400; short += 37) {
      shorts.push(short);
    }
    for (const short of shorts) {
      for (const shape of [1, 4 / 3, 16 / 9, 2.2, 3.7, 4, 5.33, 6, 60, 127, 150]) {
        const long = Math.round(short * shape);
        for (const [Width, Height] of [
          [long, short],
          [short, long],
        ] as const) {
          const context = build();
          context.client.probed = source({ Width, Height });
          context.storage.objects.add(STORAGE_KEY);
          const { state } = await context.host.uploaded(video(STORAGE_KEY));
          const tooSmall = Math.min(short, (short * 4096) / long) < 32;
          expect(state, `${Width}x${Height}`).toBe(tooSmall ? "failed" : "processing");
          const outputs = context.client
            .sent(CreateJobCommand)
            .flatMap(({ input }) => input.Settings!.OutputGroups![0]!.Outputs!);
          expect(outputs.length > 0, `${Width}x${Height}`).toBe(!tooSmall);
          for (const { VideoDescription } of outputs) {
            const width = VideoDescription!.Width!;
            const height = VideoDescription!.Height!;
            const size = `${Width}x${Height} as ${width}x${height}`;
            expect(width % 2 || height % 2, size).toBe(0);
            expect(Math.min(width, height), size).toBeGreaterThanOrEqual(32);
            expect(Math.min(width, height), size).toBeLessThanOrEqual(1080);
            expect(Math.max(width, height), size).toBeLessThanOrEqual(4096);
            expect(width <= Width && height <= Height, size).toBe(true);
          }
        }
      }
    }
  });

  it("gives a size between two steps a bitrate between theirs, by pixel count", async () => {
    const bitrates = async (Width: number, Height: number) =>
      (await outputsFor(source({ Width, Height }))).outputs.map(
        ({ VideoDescription }) => VideoDescription!.CodecSettings!.H264Settings!.MaxBitrate,
      );
    expect(await bitrates(1920, 1080)).toEqual([5_000_000, 2_800_000, 1_400_000]);
    expect(await bitrates(1920, 1040)).toEqual([4_712_099, 2_800_000, 1_400_000]);
    expect(await bitrates(640, 360)).toEqual([787_500]);
    expect(await bitrates(5760, 1080)).toEqual([3_042_489, 2_800_000, 1_400_000]);
  });

  it("measures a turned phone video as it is shown", async () => {
    const top = async (Rotation: number, format: Container["Format"]) =>
      (await outputsFor(source({ Width: 1920, Height: 1080, Rotation }, { format }))).sizes[0];
    const upright = [1080, 1920];
    const level = [1920, 1080];
    expect(await top(90, "mp4")).toEqual(upright);
    expect(await top(270, "quicktime")).toEqual(upright);
    expect(await top(91, "mp4")).toEqual(upright);
    expect(await top(180, "mp4")).toEqual(level);
    expect(await top(45, "mp4")).toEqual(level);
    expect(await top(90, "matroska")).toEqual(level);
  });

  it("asks for no audio when the source has none", async () => {
    const { input, outputs } = await outputsFor(
      source({ Width: 1920, Height: 1080 }, { audio: false }),
    );
    expect(outputs).toHaveLength(3);
    for (const output of outputs) {
      expect(output).not.toHaveProperty("AudioDescriptions");
    }
    expect(input).not.toHaveProperty("AudioSelectors");
    expect(input.VideoSelector).toEqual({ Rotate: "AUTO" });
  });

  it("encodes at the source's size when the probe gives none", async () => {
    for (const probed of [
      undefined,
      source({}),
      source(null),
      awsError("UnprocessableEntityException", 422),
    ]) {
      const { outputs, sizes } = await outputsFor(probed);
      expect(sizes).toEqual([[undefined, undefined]]);
      expect(outputs[0]!.AudioDescriptions).toHaveLength(1);
    }
  });

  it("starts no job when the probe is refused", async () => {
    ctx.client.probed = awsError("ForbiddenException", 403);
    await expect(started()).rejects.toThrow("ForbiddenException");
    expect(ctx.client.sent(CreateJobCommand)).toEqual([]);
  });

  it("a job template without an input gets the built-in one", async () => {
    for (const Inputs of [undefined, []]) {
      const templated = build({ jobTemplate: "lms" });
      const given = template(["HLS_GROUP_SETTINGS"]);
      given.Settings!.Inputs = Inputs;
      templated.client.templates.set("lms", given);
      await started(templated);
      expect(templated.client.sent(CreateJobCommand)[0]!.input.Settings!.Inputs).toEqual([
        {
          FileInput: `s3://lms/${STORAGE_KEY}`,
          AudioSelectors: { "Audio Selector 1": { DefaultSelection: "DEFAULT" } },
          VideoSelector: { Rotate: "AUTO" },
          TimecodeSource: "ZEROBASED",
        },
      ]);
    }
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
    expect(templated.client.sent(ProbeCommand)).toEqual([]);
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
              ProgressiveWriteHlsManifest: "DISABLED",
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
    expect(ctx.client.sent(GetJobTemplateCommand)).toEqual([]);
  });

  it("check names a refused ListJobs", async () => {
    await ctx.host.check();
    expect(ctx.client.sent(ListJobsCommand).map(({ input }) => input)).toEqual([{ MaxResults: 1 }]);
    ctx.client.listError = awsError("ForbiddenException", 403);
    await expect(ctx.host.check()).rejects.toThrow(/mediaconvert:ListJobs/);
    ctx.client.listError = awsError("InternalServerErrorException", 500);
    await expect(ctx.host.check()).rejects.toThrow("InternalServerErrorException");
  });

  describe("check of the bucket", () => {
    it("asks for one key under the host's own prefix, which no video has", async () => {
      const stat = vi.spyOn(ctx.storage, "stat");
      await ctx.host.check();
      expect(stat.mock.calls).toEqual([["org/startup-check/video/startup-check/hls/index.m3u8"]]);
    });

    it("names the permission a refused principal needs", async () => {
      const refused = awsError("Forbidden", 403);
      vi.spyOn(ctx.storage, "stat").mockRejectedValue(refused);
      const error = await ctx.host.check().then(
        () => undefined,
        (thrown: Error) => thrown,
      );
      expect(error?.message).toBe(
        "The storage adapter's AWS credentials may not look for a file in the bucket lms: they need s3:ListBucket on arn:aws:s3:::lms, and s3:GetObject on its objects",
      );
      expect(error?.cause).toBe(refused);
    });

    it("gives the reason of any other failure", async () => {
      vi.spyOn(ctx.storage, "stat").mockRejectedValue(new Error("S3 did not answer in 10 s: stat"));
      await expect(ctx.host.check()).rejects.toThrow(
        "The storage bucket lms could not be read: S3 did not answer in 10 s: stat",
      );
    });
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

  it("a video whose job record is gone is ready while its stream exists", async () => {
    const gone = video(`${STORAGE_KEY}#1766484000000-gone00`);
    ctx.storage.objects.add(STORAGE_KEY);
    writeHls(ctx.storage);
    expect(await ctx.host.status(gone)).toEqual({ state: "ready", durationSeconds: null });
  });

  it("a video whose job record and stream are gone is missing", async () => {
    ctx.storage.objects.add(STORAGE_KEY);
    expect(await ctx.host.status(video(`${STORAGE_KEY}#1766484000000-gone00`))).toMatchObject({
      state: "failed",
      stage: "missing",
    });
  });

  function later(context = ctx) {
    context.clock.now = new Date(context.clock.now.getTime() + 15 * 60_000);
  }

  function addOthers(count: number, status: Job["Status"], context = ctx) {
    for (let i = 0; i < count; i += 1) {
      const id = `1766484000000-${status!.toLowerCase()}${i}`;
      context.client.jobs.set(id, {
        Id: id,
        Role: CONFIG.roleArn,
        Settings: { Inputs: [{ FileInput: "s3://lms/other.mp4" }] },
        UserMetadata: i % 2 ? { orgId: "org_1", assetId: "asset_2" } : undefined,
        Queue: queueArn("Default"),
        Status: status,
      });
    }
  }

  it("uploaded finds the running job when its key was lost", async () => {
    const key = await started();
    addOthers(25, "SUBMITTED");
    addOthers(25, "PROGRESSING");
    later();
    ctx.client.commands.length = 0;
    expect(await ctx.host.uploaded(video(STORAGE_KEY))).toEqual({ state: "processing", key });
    expect(ctx.client.sent(ListJobsCommand).map(({ input }) => input)).toEqual([
      { Status: "SUBMITTED", Order: "DESCENDING", MaxResults: 20 },
      { Status: "SUBMITTED", Order: "DESCENDING", MaxResults: 20, NextToken: "20" },
    ]);
    jobOf(key).Status = "PROGRESSING";
    expect(await ctx.host.status(video(STORAGE_KEY))).toEqual({ state: "processing", key });
    expect(ctx.client.sent(CreateJobCommand)).toEqual([]);
  });

  it("uploaded answers ready from the stream of a finished job whose key was lost", async () => {
    const key = await started();
    jobOf(key).Status = "COMPLETE";
    writeHls(ctx.storage);
    later();
    ctx.client.commands.length = 0;
    expect(await ctx.host.uploaded(video(STORAGE_KEY))).toEqual({
      state: "ready",
      durationSeconds: null,
    });
    expect(ctx.client.commands).toEqual([]);
  });

  it("uploaded starts no job when the job finishes during the lookup", async () => {
    const key = await started();
    jobOf(key).Status = "PROGRESSING";
    later();
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      if (command instanceof ListJobsCommand && command.input.Status === "PROGRESSING") {
        jobOf(key).Status = "COMPLETE";
        writeHls(ctx.storage);
      }
      return send(command);
    };
    expect(await ctx.host.uploaded(video(STORAGE_KEY))).toEqual({
      state: "ready",
      durationSeconds: null,
    });
    expect(ctx.client.sent(CreateJobCommand)).toHaveLength(1);
  });

  it("uploaded starts a new job after one that failed or was canceled", async () => {
    let last = await started();
    for (const status of ["ERROR", "CANCELED"] as const) {
      jobOf(last).Status = status;
      later();
      const answer = await ctx.host.uploaded(video(STORAGE_KEY));
      expect(answer).toMatchObject({ state: "processing" });
      expect(answer).not.toHaveProperty("key", last);
      last = (answer as { key: string }).key;
    }
    expect(ctx.client.sent(CreateJobCommand)).toHaveLength(3);
  });

  it("the lookup reads at most 5 pages of each status, then a job starts", async () => {
    addOthers(120, "SUBMITTED");
    addOthers(120, "PROGRESSING");
    await started();
    const listed = ctx.client.sent(ListJobsCommand).map(({ input }) => input.Status);
    expect(listed.filter((status) => status === "SUBMITTED")).toHaveLength(5);
    expect(listed.filter((status) => status === "PROGRESSING")).toHaveLength(5);
    expect(ctx.client.sent(CreateJobCommand)).toHaveLength(1);
  });

  it("a lookup on a quiet account costs two ListJobs requests", async () => {
    await started();
    expect(ctx.client.sent(ListJobsCommand)).toHaveLength(2);
  });

  it("five lookups at once stay inside AWS's burst on a busy account", async () => {
    addOthers(520, "SUBMITTED");
    addOthers(520, "PROGRESSING");
    const answers = await Promise.all(
      ["a", "b", "c", "d", "e"].map((letter) => {
        const assetId = `ast_${letter.repeat(27)}`;
        const key = `org/org_1/video/${assetId}/lesson-1.mp4`;
        ctx.storage.objects.add(key);
        return ctx.host.uploaded({ orgId: "org_1", assetId, key });
      }),
    );
    expect(answers.map(({ state }) => state)).toEqual(Array(5).fill("processing"));
    expect(ctx.client.sent(ListJobsCommand).length).toBeLessThanOrEqual(50);
    expect(ctx.client.sent(CreateJobCommand)).toHaveLength(5);
  });

  it("the lookup stops after 10 seconds, then a job starts", async () => {
    addOthers(120, "SUBMITTED");
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      if (command instanceof ListJobsCommand) {
        ctx.clock.now = new Date(ctx.clock.now.getTime() + 3_000);
      }
      return send(command);
    };
    await started();
    expect(ctx.client.sent(ListJobsCommand)).toHaveLength(4);
    expect(ctx.client.sent(CreateJobCommand)).toHaveLength(1);
  });

  it("uploaded starts no job when ListJobs fails", async () => {
    ctx.client.listError = awsError("InternalServerErrorException", 500);
    await expect(started()).rejects.toThrow("InternalServerErrorException");
    expect(ctx.client.sent(CreateJobCommand)).toEqual([]);
  });

  it("uploaded starts no job when ListJobs is throttled", async () => {
    ctx.client.throttles.add(ListJobsCommand);
    await expect(started()).rejects.toThrow("MediaConvert's request rate was exceeded: ListJobs");
    expect(ctx.client.sent(CreateJobCommand)).toEqual([]);
  });

  it("a throttled CreateJob is named, and the next call creates the job", async () => {
    ctx.client.throttles.add(CreateJobCommand);
    await expect(started()).rejects.toThrow("MediaConvert's request rate was exceeded: CreateJob");
    expect(ctx.client.jobs.size).toBe(0);
    ctx.client.throttles.clear();
    later();
    await started();
    expect(ctx.client.jobs.size).toBe(1);
  });

  it("names a refused CreateJob and starts nothing", async () => {
    const refusal = refusedRequest();
    ctx.client.refusals.set(CreateJobCommand, refusal);
    const error = await started().catch((e: unknown) => e);
    expect(error).toHaveProperty("message", `MediaConvert refused CreateJob: ${refusal.message}`);
    expect(error).toHaveProperty("cause", refusal);
    expect(ctx.client.jobs.size).toBe(0);
  });

  it("names every other operation AWS refused", async () => {
    const key = await started();
    const denied = awsError("AccessDeniedException", 403);
    const named = (operation: string) => `MediaConvert refused ${operation}: AccessDeniedException`;

    ctx.client.refusals.set(GetJobCommand, denied);
    const unread = await ctx.host.status(video(key)).catch((e: unknown) => e);
    expect(unread).toHaveProperty("message", named("GetJob"));
    expect(unread).toHaveProperty("cause", denied);
    ctx.client.refusals.clear();

    ctx.client.refusals.set(CancelJobCommand, denied);
    const uncanceled = await ctx.host.remove(key).catch((e: unknown) => e);
    expect(uncanceled).toHaveProperty(
      "message",
      `The files of ${STORAGE_KEY} were deleted, but the MediaConvert job ${key.split("#")[1]} is still running, so it may write output back to ${PREFIX}hls/. ${named("CancelJob")}`,
    );
    expect(uncanceled).toHaveProperty("cause.message", named("CancelJob"));
    expect(uncanceled).toHaveProperty("cause.cause", denied);
    ctx.client.refusals.clear();

    const others = build();
    others.client.refusals.set(ProbeCommand, denied);
    await expect(started(others)).rejects.toThrow(named("Probe"));
    others.client.refusals.set(ListJobsCommand, denied);
    await expect(started(others)).rejects.toThrow(named("ListJobs"));
    const templated = build({ jobTemplate: "lms" });
    templated.client.refusals.set(GetJobTemplateCommand, denied);
    await expect(templated.host.check()).rejects.toThrow(named("GetJobTemplate"));
  });

  it("keeps its own answers to the refusals it knows", async () => {
    const key = await started();
    jobOf(key).Status = "PROGRESSING";
    const running = await ctx.host.remove(key).catch((e: unknown) => e);
    expect(running).toHaveProperty(
      "message",
      `The files of ${STORAGE_KEY} were deleted, but the MediaConvert job ${key.split("#")[1]} is still running, so it may write output back to ${PREFIX}hls/`,
    );
    expect(running).toHaveProperty("cause.name", "ConflictException");

    ctx.client.refusals.set(ListJobsCommand, awsError("ForbiddenException", 403));
    await expect(ctx.host.check()).rejects.toThrow(
      /^The API's AWS credentials may not call mediaconvert:ListJobs$/,
    );
    await expect(build({ jobTemplate: "gone" }).host.check()).rejects.toThrow(
      /^The MediaConvert job template "gone" does not exist in eu-west-1$/,
    );
  });

  it("names the operation of a connection that failed", async () => {
    const key = await started();
    const refused = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:443"), {
      code: "ECONNREFUSED",
    });
    ctx.client.refusals.set(GetJobCommand, refused);
    const unread = await ctx.host.status(video(key)).catch((e: unknown) => e);
    expect(unread).toHaveProperty(
      "message",
      "MediaConvert could not be reached for GetJob: connect ECONNREFUSED 10.0.0.1:443",
    );
    expect(unread).toHaveProperty("cause", refused);

    const several = new AggregateError([refused, new Error("connect ENETUNREACH ::1:443")]);
    ctx.client.refusals.set(ListJobsCommand, several);
    const unchecked = await ctx.host.check().catch((e: unknown) => e);
    expect(unchecked).toHaveProperty(
      "message",
      "MediaConvert could not be reached for ListJobs: connect ECONNREFUSED 10.0.0.1:443; connect ENETUNREACH ::1:443",
    );
    expect(unchecked).toHaveProperty("cause", several);
  });

  it("names every other operation whose request rate was exceeded", async () => {
    const context = build({ jobTemplate: "lms" });
    context.client.templates.set("lms", template(["HLS_GROUP_SETTINGS"]));
    const key = await started(context);
    const named = (operation: string) => `MediaConvert's request rate was exceeded: ${operation}`;

    context.client.throttles.add(GetJobTemplateCommand);
    await expect(context.host.check()).rejects.toThrow(named("GetJobTemplate"));
    context.client.throttles.add(GetJobCommand);
    const error = await context.host.status(video(key)).catch((e: unknown) => e);
    expect(error).toHaveProperty("message", named("GetJob"));
    expect(error).toHaveProperty("cause.name", "TooManyRequestsException");
    context.client.throttles.clear();
    context.client.throttles.add(CancelJobCommand);
    await expect(context.host.remove(key)).rejects.toHaveProperty(
      "cause.message",
      named("CancelJob"),
    );

    ctx.client.throttles.add(ProbeCommand);
    await expect(started()).rejects.toThrow(named("Probe"));
    expect(ctx.client.sent(CreateJobCommand)).toEqual([]);
  });

  it("the lookup names the queue the job was sent to", async () => {
    const queues = async (config: Partial<MediaConvertConfig>, given?: JobTemplate) => {
      const context = build(config);
      if (given) {
        context.client.templates.set("lms", given);
      }
      const key = await started(context);
      later(context);
      expect(await context.host.uploaded(video(STORAGE_KEY))).toMatchObject({ key });
      return new Set(context.client.sent(ListJobsCommand).map(({ input }) => input.Queue));
    };
    const templated = template(["HLS_GROUP_SETTINGS"]);
    expect(await queues({})).toEqual(new Set([undefined]));
    expect(await queues({ queue: "lms-queue" })).toEqual(new Set(["lms-queue"]));
    expect(await queues({ queue: queueArn("lms-queue") })).toEqual(new Set(["lms-queue"]));
    expect(await queues({ jobTemplate: "lms" }, templated)).toEqual(new Set(["template"]));
    const hopping = { ...templated, HopDestinations: [{ WaitMinutes: 15, Queue: "other" }] };
    expect(await queues({ jobTemplate: "lms" }, hopping)).toEqual(new Set([undefined]));
  });

  it("works with ids, a filename and a bucket of real length", async () => {
    const orgId = `org_${"a".repeat(27)}`;
    const assetId = `ast_${"b".repeat(27)}`;
    const bucket = "c".repeat(63);
    const storageKey = `org/${orgId}/video/${assetId}/${"d".repeat(116)}.mp4`;
    const { host, client, storage, clock } = build({ bucket });
    const lost = { orgId, assetId, key: storageKey };
    const { key: uploadKey } = await host.createUpload({ ...CONTRACT_UPLOAD, ...lost, storageKey });
    expect(uploadKey).toBe(storageKey);
    storage.objects.add(storageKey);
    const first = await host.uploaded(lost);
    const [job] = [...client.jobs.values()];
    expect(first).toEqual({ state: "processing", key: `${storageKey}#${job!.Id}` });
    expect(job!.Settings!.Inputs![0]!.FileInput).toBe(`s3://${bucket}/${storageKey}`);
    clock.now = new Date(NOW.getTime() + 15 * 60_000);
    expect(await host.uploaded(lost)).toEqual(first);
    expect(client.jobs.size).toBe(1);
    await host.remove(storageKey);
    expect(job!.Status).toBe("CANCELED");
    expect(storage.objects.size).toBe(0);
  });

  it("the manifest is written only when the job is complete", async () => {
    const templated = build({ jobTemplate: "lms" });
    const given = template(["HLS_GROUP_SETTINGS"]);
    given.Settings!.OutputGroups![0]!.OutputGroupSettings!.HlsGroupSettings!.ProgressiveWriteHlsManifest =
      "ENABLED";
    templated.client.templates.set("lms", given);
    for (const context of [ctx, templated]) {
      await started(context);
      const [group] = context.client.sent(CreateJobCommand)[0]!.input.Settings!.OutputGroups!;
      expect(group!.OutputGroupSettings!.HlsGroupSettings!.ProgressiveWriteHlsManifest).toBe(
        "DISABLED",
      );
    }
  });

  it("two uploaded calls at once start one job", async () => {
    ctx.storage.objects.add(STORAGE_KEY);
    const [first, second] = await Promise.all([
      ctx.host.uploaded(video(STORAGE_KEY)),
      ctx.host.uploaded(video(STORAGE_KEY)),
    ]);
    expect(second).toEqual(first);
    expect(ctx.client.jobs.size).toBe(1);
  });

  describe("a call that gets no answer", () => {
    const KEY = `${STORAGE_KEY}#1766484000000-job001`;
    let server: Server;

    beforeEach(async () => {
      vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIDEXAMPLE");
      vi.stubEnv("AWS_SECRET_ACCESS_KEY", "aws-secret-example");
      server = createServer(() => {});
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      server.closeAllConnections();
      server.close();
    });

    function silent() {
      const { port } = server.address() as AddressInfo;
      const storage = new MemoryStorage();
      storage.objects.add(STORAGE_KEY);
      const config = { ...CONFIG, endpoint: `http://127.0.0.1:${port}` };
      return { storage, host: new MediaConvertVideoHost(config, storage, { timeoutMs: 30 }) };
    }

    it("is given up and named, without a secret", async () => {
      const { storage, host } = silent();
      const errors = [
        [await host.status(video(KEY)).catch((e: unknown) => e), "GetJob"],
        [await host.uploaded(video(STORAGE_KEY)).catch((e: unknown) => e), "ListJobs"],
        [await host.check().catch((e: unknown) => e), "ListJobs"],
        [
          await host.remove(KEY).catch((e: unknown) => e),
          "GetJob",
          `The files of ${STORAGE_KEY} were deleted, but the MediaConvert job 1766484000000-job001 may still be running and may write output back to ${PREFIX}hls/. MediaConvert timed out: CancelJob | `,
        ],
      ] as const;
      for (const [error, operation, left = ""] of errors) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toBe(`${left}MediaConvert timed out: ${operation}`);
        const shown = inspect(error, { depth: 10 });
        for (const secret of ["aws-secret-example", "AKIDEXAMPLE", SECRET]) {
          expect(shown).not.toContain(secret);
        }
      }
      expect(storage.objects.size).toBe(0);
    });
  });

  it("refuses a token secret under 32 bytes without quoting it", () => {
    for (const tokenSecret of ["", "changeme", "s".repeat(31), "\u00e9".repeat(15)]) {
      let message = "";
      try {
        build({ tokenSecret });
      } catch (error) {
        message = String(error);
      }
      expect(message).toMatch(/MediaConvert tokenSecret must be at least 32 bytes/);
      if (tokenSecret) {
        expect(message).not.toContain(tokenSecret);
      }
    }
    for (const tokenSecret of ["s".repeat(32), "\u00e9".repeat(16)]) {
      expect(() => build({ tokenSecret })).not.toThrow();
    }
  });

  it("refuses AWS credentials that no header can carry, without quoting them", () => {
    const given = {
      accessKeyId: "AKIDGIVEN",
      secretAccessKey: "given-secret",
      sessionToken: "given-session",
    };
    for (const option of ["accessKeyId", "secretAccessKey", "sessionToken"] as const) {
      for (const value of [
        "",
        "hidden\nvalue",
        "hidden value",
        "hidden\u0000value",
        "hidden\u00e9",
      ]) {
        let message = "";
        try {
          build({ credentials: { ...given, [option]: value } });
        } catch (error) {
          message = String(error);
        }
        expect(message).toContain(`MediaConvert credentials.${option} must`);
        expect(message).not.toContain("hidden");
      }
    }
    expect(() => build({ credentials: given })).not.toThrow();
  });

  describe("the AWS credentials", () => {
    const requests: IncomingMessage["headers"][] = [];
    let server: Server;

    beforeEach(async () => {
      vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIDFROMCHAIN");
      vi.stubEnv("AWS_SECRET_ACCESS_KEY", "chain-secret-example");
      vi.stubEnv("AWS_SESSION_TOKEN", undefined);
      requests.length = 0;
      server = createServer((request, response) => {
        requests.push(request.headers);
        response.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      server.closeAllConnections();
      server.close();
    });

    async function called(credentials?: MediaConvertConfig["credentials"]) {
      const { port } = server.address() as AddressInfo;
      const config = {
        ...CONFIG,
        endpoint: `http://127.0.0.1:${port}`,
        ...(credentials ? { credentials } : {}),
      };
      await new MediaConvertVideoHost(config, new MemoryStorage()).check();
      return requests.at(-1)!;
    }

    it("are the ones in the config", async () => {
      const headers = await called({ accessKeyId: "AKIDGIVEN", secretAccessKey: "given-secret" });
      expect(headers.authorization).toContain("Credential=AKIDGIVEN/");
      expect(headers["x-amz-security-token"]).toBeUndefined();
    });

    it("carry the session token in the config", async () => {
      const headers = await called({
        accessKeyId: "ASIAGIVEN",
        secretAccessKey: "given-secret",
        sessionToken: "given-session",
      });
      expect(headers.authorization).toContain("Credential=ASIAGIVEN/");
      expect(headers["x-amz-security-token"]).toBe("given-session");
    });

    it("may be a resolved SDK identity, with an expiration and a source", async () => {
      const identity = {
        accessKeyId: "ASIAGIVEN",
        secretAccessKey: "given-secret",
        sessionToken: "given-session",
        expiration: new Date(Date.now() + 3_600_000),
        $source: { CREDENTIALS_STS_ASSUME_ROLE: "i" },
        accountId: "",
      };
      const headers = await called(identity);
      expect(headers.authorization).toContain("Credential=ASIAGIVEN/");
      expect(headers["x-amz-security-token"]).toBe("given-session");
    });

    it("come from the SDK's default chain when the config has none", async () => {
      const headers = await called();
      expect(headers.authorization).toContain("Credential=AKIDFROMCHAIN/");
    });
  });

  it("the lookup gives up a page that is not answered in time", async () => {
    const hanging = build({}, 20);
    const send = hanging.client.send.bind(hanging.client);
    let answered = 0;
    hanging.client.send = async (command, options?: { abortSignal?: AbortSignal }) => {
      if (!(command instanceof ListJobsCommand)) {
        return send(command);
      }
      if (answered > 0) {
        answered -= 1;
        return send(command);
      }
      return new Promise((_, reject) => {
        options!.abortSignal!.addEventListener("abort", () => reject(awsError("AbortError", 0)));
      });
    };
    await expect(started(hanging)).rejects.toThrow("MediaConvert timed out: ListJobs");
    expect(hanging.client.sent(CreateJobCommand)).toEqual([]);

    answered = 1;
    await started(hanging);
    expect(hanging.client.sent(CreateJobCommand)).toHaveLength(1);
  });

  it("an error other than not found is thrown", async () => {
    const key = await started();
    ctx.client.send = async () => {
      throw awsError("InternalServerErrorException", 500);
    };
    await expect(ctx.host.status(video(key))).rejects.toThrow("InternalServerErrorException");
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

  it("remove cancels a queued job, then removes everything under the asset's prefix", async () => {
    const other = "org/org_1/video/asset_10/lesson-1.mp4";
    const key = await started();
    ctx.storage.objects.add(other);
    for (let i = 0; i < 60; i += 1) {
      ctx.storage.objects.add(`${PREFIX}hls/index_1080p_${i}.ts`);
    }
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
    await expect(ctx.host.remove(key)).resolves.toBeUndefined();
  });

  it("remove deletes everything of a transcoding video, then names the job still running", async () => {
    const key = await started();
    const jobId = key.split("#")[1]!;
    writeHls(ctx.storage);
    jobOf(key).Status = "PROGRESSING";
    const error = await ctx.host.remove(key).catch((e: unknown) => e);
    expect(error).toHaveProperty("message", expect.stringContaining(jobId));
    expect(error).toHaveProperty("cause.name", "ConflictException");
    expect(ctx.client.sent(CancelJobCommand)).toHaveLength(1);
    expect(ctx.storage.objects.size).toBe(0);

    writeHls(ctx.storage);
    jobOf(key).Status = "COMPLETE";
    await expect(ctx.host.remove(key)).resolves.toBeUndefined();
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove reports a job that ends while the files are deleted", async () => {
    const key = await started();
    jobOf(key).Status = "PROGRESSING";
    const list = ctx.storage.list.bind(ctx.storage);
    ctx.storage.list = async (prefix) => {
      const objects = await list(prefix);
      jobOf(key).Status = "COMPLETE";
      writeHls(ctx.storage);
      return objects;
    };
    await expect(ctx.host.remove(key)).rejects.toThrow(key.split("#")[1]);
  });

  it("remove deletes everything of a completed video", async () => {
    const key = await started();
    writeHls(ctx.storage);
    jobOf(key).Status = "COMPLETE";
    await expect(ctx.host.remove(key)).resolves.toBeUndefined();
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove deletes the files when the job cannot be read", async () => {
    const key = await started();
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      if (command instanceof GetJobCommand || command instanceof CancelJobCommand) {
        throw awsError("InternalServerErrorException", 500);
      }
      return send(command);
    };
    await expect(ctx.host.remove(key)).rejects.toThrow("InternalServerErrorException");
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove finds and cancels every running job of a key without one", async () => {
    const key = await started();
    const second = { ...jobOf(key), Id: "1766484000000-second" };
    ctx.client.jobs.set(second.Id, second);
    await ctx.host.remove(STORAGE_KEY);
    expect(jobOf(key).Status).toBe("CANCELED");
    expect(second.Status).toBe("CANCELED");
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove deletes the files when ListJobs fails, then throws", async () => {
    await started();
    ctx.client.listError = awsError("InternalServerErrorException", 500);
    await expect(ctx.host.remove(STORAGE_KEY)).rejects.toThrow("InternalServerErrorException");
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove says what it left behind when the job cannot be read", async () => {
    for (const [fail, reason] of [
      [
        (client: FakeMediaConvert) => client.throttles.add(GetJobCommand),
        "MediaConvert's request rate was exceeded: GetJob",
      ],
      [
        (client: FakeMediaConvert) =>
          client.refusals.set(GetJobCommand, awsError("TimeoutError", 0)),
        "MediaConvert timed out: GetJob",
      ],
      [
        (client: FakeMediaConvert) =>
          client.refusals.set(GetJobCommand, awsError("AccessDeniedException", 403)),
        "MediaConvert refused GetJob: AccessDeniedException",
      ],
    ] as const) {
      const context = build();
      const key = await started(context);
      fail(context.client);
      for (const removed of [key, STORAGE_KEY]) {
        context.client.jobs.get(key.split("#")[1]!)!.Status = "PROGRESSING";
        context.storage.objects.add(STORAGE_KEY);
        writeHls(context.storage);
        const error = await context.host.remove(removed).catch((e: unknown) => e);
        expect(error).toHaveProperty(
          "message",
          `The files of ${STORAGE_KEY} were deleted, but the MediaConvert job ${key.split("#")[1]} may still be running and may write output back to ${PREFIX}hls/. ${reason}`,
        );
        expect(error).toHaveProperty("cause.message", reason);
        expect(context.storage.objects.size).toBe(0);
      }
    }
  });

  it("remove names every job it found when one of them cannot be read", async () => {
    const key = await started();
    const second = { ...jobOf(key), Id: "1766484000000-second", Status: "PROGRESSING" as const };
    ctx.client.jobs.set(second.Id, second);
    jobOf(key).Status = "PROGRESSING";
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      if (command instanceof GetJobCommand && command.input.Id === second.Id) {
        throw throttled();
      }
      return send(command);
    };
    const error = await ctx.host.remove(STORAGE_KEY).catch((e: unknown) => e);
    for (const part of [key.split("#")[1], second.Id, "may still be running"]) {
      expect(error).toHaveProperty("message", expect.stringContaining(part!));
    }
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove says what a failed or throttled lookup left behind", async () => {
    const left = `The files of ${STORAGE_KEY} were deleted, but the lookup of its MediaConvert job failed, so a running job could not be ruled out, and it may write output back to ${PREFIX}hls/.`;
    for (const [fail, reason] of [
      [
        (client: FakeMediaConvert) => client.throttles.add(ListJobsCommand),
        "MediaConvert's request rate was exceeded: ListJobs",
      ],
      [
        (client: FakeMediaConvert) =>
          client.refusals.set(ListJobsCommand, awsError("AccessDeniedException", 403)),
        "MediaConvert refused ListJobs: AccessDeniedException",
      ],
      [
        (client: FakeMediaConvert) =>
          client.refusals.set(ListJobsCommand, new Error("getaddrinfo ENOTFOUND")),
        "MediaConvert could not be reached for ListJobs: getaddrinfo ENOTFOUND",
      ],
    ] as const) {
      const context = build();
      await started(context);
      writeHls(context.storage);
      fail(context.client);
      const error = await context.host.remove(STORAGE_KEY).catch((e: unknown) => e);
      expect(error).toHaveProperty("message", `${left} ${reason}`);
      expect(error).toHaveProperty("cause.message", reason);
      expect(context.storage.objects.size).toBe(0);
    }
  });

  it("remove says so too when a job it found cannot be read", async () => {
    const key = await started();
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      if (command instanceof ListJobsCommand && command.input.Status === "PROGRESSING") {
        throw throttled();
      }
      return send(command);
    };
    ctx.client.throttles.add(GetJobCommand);
    await expect(ctx.host.remove(STORAGE_KEY)).rejects.toThrow(
      /could not be ruled out.*request rate was exceeded: ListJobs$/,
    );
    expect(jobOf(key).Status).toBe("CANCELED");
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove names the jobs a failed lookup had found", async () => {
    const key = await started();
    const id = key.split("#")[1]!;
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      if (command instanceof ListJobsCommand && command.input.Status === "PROGRESSING") {
        throw throttled();
      }
      return send(command);
    };
    const left = (found: string) =>
      `The files of ${STORAGE_KEY} were deleted, but the lookup of its MediaConvert job failed, so a running job could not be ruled out, and it may write output back to ${PREFIX}hls/. ${found}MediaConvert's request rate was exceeded: ListJobs`;
    const removed = async () => {
      ctx.storage.objects.add(STORAGE_KEY);
      const error = await ctx.host.remove(STORAGE_KEY).catch((e: unknown) => e);
      expect(ctx.storage.objects.size).toBe(0);
      expect(error).toHaveProperty(
        "cause.message",
        "MediaConvert's request rate was exceeded: ListJobs",
      );
      return (error as Error).message;
    };

    ctx.client.throttles.add(CancelJobCommand);
    expect(await removed()).toBe(
      left(
        `The lookup had found the job ${id}, which may still be running (MediaConvert's request rate was exceeded: CancelJob). `,
      ),
    );

    ctx.client.refusals.set(GetJobCommand, awsError("AccessDeniedException", 403));
    expect(await removed()).toBe(
      left(
        `The lookup had found the job ${id}, which may still be running (MediaConvert's request rate was exceeded: CancelJob | MediaConvert refused GetJob: AccessDeniedException). `,
      ),
    );

    ctx.client.throttles.clear();
    ctx.client.refusals.clear();
    expect(await removed()).toBe(left(""));
    expect(jobOf(key).Status).toBe("CANCELED");
  });

  it("remove says what refused the connection", async () => {
    const refused = (address: string) => new Error(`connect ECONNREFUSED ${address}:443`);
    const inner = [refused("10.0.0.1"), refused("10.0.0.2"), refused("10.0.0.1")];
    const reason = "connect ECONNREFUSED 10.0.0.1:443; connect ECONNREFUSED 10.0.0.2:443";
    for (const error of [
      new AggregateError(inner),
      new AggregateError([new AggregateError(inner)]),
      new Error("", { cause: new AggregateError(inner) }),
      new AggregateError([
        new AggregateError(inner.slice(0, 2)),
        new AggregateError(inner.slice(1)),
      ]),
      new AggregateError(inner.map(({ message }) => message)),
      new AggregateError([inner[0], new Error("", { cause: inner[1]!.message })]),
    ]) {
      const context = build();
      context.storage.objects.add(STORAGE_KEY);
      context.client.refusals.set(ListJobsCommand, error);
      const thrown = await context.host.remove(STORAGE_KEY).catch((e: unknown) => e);
      expect((thrown as Error).message.split(`${PREFIX}hls/. `)[1]).toBe(
        `MediaConvert could not be reached for ListJobs: ${reason}`,
      );
    }
    ctx.storage.objects.add(STORAGE_KEY);
    ctx.client.refusals.set(ListJobsCommand, new AggregateError([]));
    await expect(ctx.host.remove(STORAGE_KEY)).rejects.toThrow(/ListJobs: AggregateError$/);
  });

  it("remove deletes the files whatever the errors look like", async () => {
    const loop = new Error("");
    loop.cause = loop;
    const nested = new AggregateError([]);
    nested.errors.push(nested, loop);
    for (const error of [loop, nested]) {
      const context = build();
      const key = await started(context);
      const id = key.split("#")[1]!;
      context.client.jobs.get(id)!.Status = "PROGRESSING";
      context.client.refusals.set(CancelJobCommand, error);
      await expect(context.host.remove(key)).rejects.toThrow(
        `The files of ${STORAGE_KEY} were deleted, but the MediaConvert job ${id} is still running, so it may write output back to ${PREFIX}hls/. MediaConvert could not be reached for CancelJob: ${error.name}`,
      );
      expect(context.storage.objects.size).toBe(0);
    }
  });

  it("remove builds the text of its error after the delete", async () => {
    const key = await started();
    jobOf(key).Status = "PROGRESSING";
    let jobRead = false;
    const conflict = awsError("ConflictException", 409);
    Object.defineProperty(conflict, "name", {
      get() {
        if (jobRead && ctx.storage.objects.size > 0) {
          throw new Error("the files are still there");
        }
        return "ConflictException";
      },
    });
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      if (command instanceof CancelJobCommand) {
        throw conflict;
      }
      jobRead ||= command instanceof GetJobCommand;
      return send(command);
    };
    await expect(ctx.host.remove(key)).rejects.toThrow(/is still running/);
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove gives each job it names its own reasons, and a reason once", async () => {
    const key = await started();
    const first = key.split("#")[1]!;
    const second = "1766484000000-second";
    const third = "1766484000000-third";
    for (const id of [second, third]) {
      ctx.client.jobs.set(id, { ...jobOf(key), Id: id });
    }
    const refuse = new Map<string, Error>();
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      const input = (command as GetJobCommand).input;
      const error = refuse.get(`${(command as object).constructor.name} ${input.Id}`);
      if (error) {
        throw error;
      }
      return send(command);
    };
    for (const id of [first, second, third]) {
      ctx.client.jobs.get(id)!.Status = "PROGRESSING";
    }
    const files = `The files of ${STORAGE_KEY} were deleted, but`;
    const reason = "MediaConvert's request rate was exceeded: CancelJob";
    const denied = "MediaConvert refused GetJob: AccessDeniedException";
    const removed = async () => {
      ctx.storage.objects.add(STORAGE_KEY);
      return ((await ctx.host.remove(STORAGE_KEY).catch((e: unknown) => e)) as Error).message;
    };

    refuse.set(`CancelJobCommand ${second}`, throttled());
    const ids = [third, second, first].join(", ");
    expect(await removed()).toBe(
      `${files} the MediaConvert job ${ids} is still running, so it may write output back to ${PREFIX}hls/. ${second}: ${reason}`,
    );

    refuse.set(`CancelJobCommand ${first}`, throttled());
    refuse.set(`GetJobCommand ${first}`, awsError("AccessDeniedException", 403));
    expect(await removed()).toBe(
      `${files} the MediaConvert job ${ids} may still be running and may write output back to ${PREFIX}hls/. ${second}, ${first}: ${reason} | ${first}: ${denied}`,
    );
  });

  it("remove keeps the reasons of two jobs apart when one holds several", async () => {
    const key = await started();
    const first = key.split("#")[1]!;
    const second = "1766484000000-second";
    ctx.client.jobs.set(second, { ...jobOf(key), Id: second });
    for (const id of [first, second]) {
      ctx.client.jobs.get(id)!.Status = "PROGRESSING";
    }
    const refused = (address: string) => new Error(`connect ECONNREFUSED ${address}:443`);
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      if (command instanceof CancelJobCommand) {
        throw command.input.Id === second
          ? new AggregateError([refused("10.0.0.1"), refused("10.0.0.2")])
          : throttled();
      }
      return send(command);
    };
    await expect(ctx.host.remove(STORAGE_KEY)).rejects.toThrow(
      `hls/. ${second}: MediaConvert could not be reached for CancelJob: connect ECONNREFUSED 10.0.0.1:443; connect ECONNREFUSED 10.0.0.2:443 | ${first}: MediaConvert's request rate was exceeded: CancelJob`,
    );
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove keeps what it knows of a job when the storage fails", async () => {
    const outage = new Error("SlowDown");
    const failing = async (prepare: (context: typeof ctx, id: string) => void) => {
      const context = build();
      const key = await started(context);
      prepare(context, key.split("#")[1]!);
      context.storage.remove = async () => {
        throw outage;
      };
      const remove = (each: string) => context.host.remove(each).catch((e: unknown) => e);
      return { id: key.split("#")[1]!, known: await remove(key), lost: await remove(STORAGE_KEY) };
    };
    const failed = `The files of ${STORAGE_KEY} could not all be deleted: SlowDown`;

    const running = await failing(({ client }, id) => {
      client.jobs.get(id)!.Status = "PROGRESSING";
    });
    for (const error of [running.known, running.lost]) {
      expect(error).toHaveProperty(
        "message",
        `${failed}. Also, the MediaConvert job ${running.id} is still running, so it may write output back to ${PREFIX}hls/`,
      );
      expect(error).toHaveProperty("cause", outage);
    }

    const unknown = await failing(({ client }) => client.throttles.add(ListJobsCommand));
    expect(unknown.lost).toHaveProperty(
      "message",
      `${failed}. Also, the lookup of its MediaConvert job failed, so a running job could not be ruled out, and it may write output back to ${PREFIX}hls/. MediaConvert's request rate was exceeded: ListJobs`,
    );
    expect(unknown.lost).toHaveProperty("cause", outage);

    const ended = await failing(({ client }, id) => {
      client.jobs.get(id)!.Status = "COMPLETE";
    });
    for (const error of [ended.known, ended.lost]) {
      expect(error).toHaveProperty("message", failed);
      expect(error).toHaveProperty("cause", outage);
    }
  });

  it("remove cancels the jobs it found before ListJobs failed", async () => {
    const key = await started();
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      if (command instanceof ListJobsCommand && command.input.Status === "PROGRESSING") {
        throw awsError("InternalServerErrorException", 500);
      }
      return send(command);
    };
    await expect(ctx.host.remove(STORAGE_KEY)).rejects.toThrow("InternalServerErrorException");
    expect(jobOf(key).Status).toBe("CANCELED");
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove says when it could not rule out a running job", async () => {
    const ended = `The files of ${STORAGE_KEY} were deleted, but the lookup of its MediaConvert job ended before it had read every job, so a running job could not be ruled out, and it may write output back to ${PREFIX}hls/`;
    for (const status of ["SUBMITTED", "PROGRESSING"] as const) {
      const context = build();
      const key = await started(context);
      context.client.jobs.get(key.split("#")[1]!)!.Status = status;
      writeHls(context.storage);
      addOthers(120, status, context);
      await expect(context.host.remove(STORAGE_KEY)).rejects.toThrow(ended);
      expect(context.storage.objects.size).toBe(0);
    }
  });

  it("remove says so too when the lookup ran out of time", async () => {
    addOthers(120, "SUBMITTED");
    ctx.storage.objects.add(STORAGE_KEY);
    const send = ctx.client.send.bind(ctx.client);
    ctx.client.send = async (command) => {
      ctx.clock.now = new Date(ctx.clock.now.getTime() + 6_000);
      return send(command);
    };
    await expect(ctx.host.remove(STORAGE_KEY)).rejects.toThrow(/could not be ruled out/);
    expect(ctx.client.sent(ListJobsCommand)).toHaveLength(2);
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove succeeds when it stops the job it found before a bound", async () => {
    addOthers(120, "SUBMITTED");
    const key = await started();
    await expect(ctx.host.remove(STORAGE_KEY)).resolves.toBeUndefined();
    expect(jobOf(key).Status).toBe("CANCELED");
    expect(ctx.storage.objects.size).toBe(0);
  });

  it("remove looks in every queue when the template cannot be read", async () => {
    for (const queue of [undefined, "lms-queue"]) {
      for (const lose of [
        (client: FakeMediaConvert) => client.templates.clear(),
        (client: FakeMediaConvert) => client.templates.set("lms", template([])),
        (client: FakeMediaConvert) => client.throttles.add(GetJobTemplateCommand),
      ]) {
        const context = build({ jobTemplate: "lms", queue });
        context.client.templates.set("lms", {
          ...template(["HLS_GROUP_SETTINGS"]),
          HopDestinations: [{ WaitMinutes: 15, Queue: "other" }],
        });
        const key = await started(context);
        const job = context.client.jobs.get(key.split("#")[1]!)!;
        job.Queue = queueArn("other");
        lose(context.client);
        await expect(context.host.remove(STORAGE_KEY)).resolves.toBeUndefined();
        expect(job.Status).toBe("CANCELED");
        expect(context.storage.objects.size).toBe(0);
      }
    }
  });

  it("remove succeeds without a job when the template cannot be read", async () => {
    const context = build({ jobTemplate: "gone" });
    context.storage.objects.add(STORAGE_KEY);
    await expect(context.host.remove(STORAGE_KEY)).resolves.toBeUndefined();
    expect(context.client.sent(ListJobsCommand)).toHaveLength(2);
    expect(context.storage.objects.size).toBe(0);
  });

  it("remove names a job that still runs after an accepted cancel", async () => {
    const key = await started();
    ctx.client.cancelStops = false;
    for (const status of ["SUBMITTED", "PROGRESSING"] as const) {
      ctx.storage.objects.add(STORAGE_KEY);
      jobOf(key).Status = "SUBMITTED";
      const send = ctx.client.send.bind(ctx.client);
      ctx.client.send = async (command) => {
        const answer = await send(command);
        if (command instanceof CancelJobCommand) {
          jobOf(key).Status = status;
        }
        return answer;
      };
      await expect(ctx.host.remove(key)).rejects.toThrow(key.split("#")[1]);
      expect(ctx.storage.objects.size).toBe(0);
    }
  });

  it("remove succeeds for a video without a job and for a job that is gone", async () => {
    ctx.storage.objects.add(STORAGE_KEY);
    await ctx.host.remove(STORAGE_KEY);
    expect(ctx.client.sent(CancelJobCommand)).toEqual([]);
    expect(ctx.storage.objects.size).toBe(0);
    await ctx.host.remove(`${STORAGE_KEY}#1766484000000-gone00`);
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
