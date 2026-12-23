import type {
  Container,
  CreateJobCommandInput,
  Input,
  JobSettings,
  JobTemplate,
  Output,
  OutputGroup,
} from "@aws-sdk/client-mediaconvert";

export interface VideoSource {
  size: { width: number; height: number } | null;
  hasAudio: boolean;
}

const AUDIO_SELECTOR = "Audio Selector 1";
const LADDER = [
  { height: 1080, maxBitrate: 5_000_000 },
  { height: 720, maxBitrate: 2_800_000 },
  { height: 480, maxBitrate: 1_400_000 },
];

const TURNED_CONTAINERS = ["mp4", "quicktime"];

export function videoSource(container: Container | undefined): VideoSource {
  const tracks = container?.Tracks ?? [];
  const video = tracks.find((track) => track.TrackType === "video")?.VideoProperties;
  const { Width: width, Height: height } = video ?? {};
  const turned =
    TURNED_CONTAINERS.includes(container?.Format ?? "") && isQuarterTurn(video?.Rotation ?? 0);
  return {
    size:
      width && height ? { width: turned ? height : width, height: turned ? width : height } : null,
    hasAudio: tracks.length === 0 || tracks.some((track) => track.TrackType === "audio"),
  };
}

function isQuarterTurn(rotation: number): boolean {
  return [90, 270].some((quarter) => Math.abs(rotation - quarter) <= 1);
}

function builtInInput(hasAudio: boolean): Input {
  return {
    ...(hasAudio ? { AudioSelectors: { [AUDIO_SELECTOR]: { DefaultSelection: "DEFAULT" } } } : {}),
    VideoSelector: { Rotate: "AUTO" },
    TimecodeSource: "ZEROBASED",
  };
}

function builtInHlsGroup({ size, hasAudio }: VideoSource): OutputGroup {
  return {
    Name: "HLS",
    OutputGroupSettings: {
      Type: "HLS_GROUP_SETTINGS",
      HlsGroupSettings: {
        SegmentControl: "SEGMENTED_FILES",
        SegmentLength: 6,
        MinSegmentLength: 0,
        DirectoryStructure: "SINGLE_DIRECTORY",
        ManifestDurationFormat: "FLOATING_POINT",
        OutputSelection: "MANIFESTS_AND_SEGMENTS",
        StreamInfResolution: "INCLUDE",
      },
    },
    Outputs: renditions(size).map((rendition) => output(rendition, hasAudio)),
  };
}

interface Rendition {
  name: string;
  size: { Width: number; Height: number } | null;
  maxBitrate: number;
}

function renditions(source: VideoSource["size"]): Rendition[] {
  if (!source) {
    return [{ name: "source", size: null, maxBitrate: LADDER[0]!.maxBitrate }];
  }
  return LADDER.filter(
    ({ height }, index) => height <= source.height || index === LADDER.length - 1,
  ).map(({ height, maxBitrate }) => ({
    name: `${height}p`,
    size: { Width: 2 * Math.round((source.width * height) / source.height / 2), Height: height },
    maxBitrate,
  }));
}

function output({ name, size, maxBitrate }: Rendition, hasAudio: boolean): Output {
  return {
    NameModifier: `_${name}`,
    ContainerSettings: { Container: "M3U8", M3u8Settings: {} },
    VideoDescription: {
      ...size,
      CodecSettings: {
        Codec: "H_264",
        H264Settings: {
          RateControlMode: "QVBR",
          MaxBitrate: maxBitrate,
          QualityTuningLevel: "SINGLE_PASS_HQ",
          FramerateControl: "INITIALIZE_FROM_SOURCE",
          GopSizeUnits: "AUTO",
        },
      },
    },
    ...(hasAudio
      ? {
          AudioDescriptions: [
            {
              AudioSourceName: AUDIO_SELECTOR,
              CodecSettings: {
                Codec: "AAC",
                AacSettings: {
                  Bitrate: 128_000,
                  CodingMode: "CODING_MODE_2_0",
                  SampleRate: 48_000,
                },
              },
            },
          ],
        }
      : {}),
  };
}

function isHls(group: OutputGroup): boolean {
  return group.OutputGroupSettings?.Type === "HLS_GROUP_SETTINGS";
}

export function hlsGroupCount(template: JobTemplate): number {
  return (template.Settings?.OutputGroups ?? []).filter(isHls).length;
}

function writeTo(group: OutputGroup, destination: string): OutputGroup {
  return {
    ...group,
    OutputGroupSettings: {
      ...group.OutputGroupSettings,
      HlsGroupSettings: {
        ...group.OutputGroupSettings?.HlsGroupSettings,
        Destination: destination,
        ProgressiveWriteHlsManifest: "DISABLED",
      },
    },
  };
}

export function templateSettings(
  template: JobTemplate,
  files: { input: string; hlsDestination: string },
): JobSettings {
  return {
    ...template.Settings,
    Inputs: [{ ...(template.Settings?.Inputs?.[0] ?? builtInInput(true)), FileInput: files.input }],
    OutputGroups: (template.Settings?.OutputGroups ?? []).map((group) =>
      isHls(group) ? writeTo(group, files.hlsDestination) : group,
    ),
  };
}

export function builtInSettings(
  source: VideoSource,
  files: { input: string; hlsDestination: string },
): JobSettings {
  return {
    TimecodeConfig: { Source: "ZEROBASED" },
    Inputs: [{ ...builtInInput(source.hasAudio), FileInput: files.input }],
    OutputGroups: [writeTo(builtInHlsGroup(source), files.hlsDestination)],
  };
}

export function jobOptions(
  template: JobTemplate | null,
  queue: string | undefined,
): Partial<CreateJobCommandInput> {
  const options = {
    AccelerationSettings: template?.AccelerationSettings,
    ElementalInferenceSettings: template?.ElementalInferenceSettings,
    HopDestinations: template?.HopDestinations,
    Priority: template?.Priority,
    StatusUpdateInterval: template?.StatusUpdateInterval,
    Queue: queue ?? template?.Queue,
  };
  return Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
}

export function lookupQueue(
  template: JobTemplate | null,
  queue: string | undefined,
): string | undefined {
  return template?.HopDestinations?.length
    ? undefined
    : (queue ?? template?.Queue)?.split(":queues/").pop();
}
