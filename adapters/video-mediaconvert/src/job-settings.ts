import type {
  CreateJobCommandInput,
  Input,
  JobSettings,
  JobTemplate,
  Output,
  OutputGroup,
} from "@aws-sdk/client-mediaconvert";

const AUDIO_SELECTOR = "Audio Selector 1";
const LADDER = [
  { height: 1080, maxBitrate: 5_000_000 },
  { height: 720, maxBitrate: 2_800_000 },
  { height: 480, maxBitrate: 1_400_000 },
];

const BUILT_IN_INPUT: Input = {
  AudioSelectors: { [AUDIO_SELECTOR]: { DefaultSelection: "DEFAULT" } },
  VideoSelector: { Rotate: "AUTO" },
  TimecodeSource: "ZEROBASED",
};

const BUILT_IN_HLS_GROUP: OutputGroup = {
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
  Outputs: LADDER.map(rendition),
};

function rendition({ height, maxBitrate }: (typeof LADDER)[number]): Output {
  return {
    NameModifier: `_${height}p`,
    ContainerSettings: { Container: "M3U8", M3u8Settings: {} },
    VideoDescription: {
      Height: height,
      CodecSettings: {
        Codec: "H_264",
        H264Settings: {
          RateControlMode: "QVBR",
          MaxBitrate: maxBitrate,
          QualityTuningLevel: "SINGLE_PASS_HQ",
          FramerateControl: "INITIALIZE_FROM_SOURCE",
          GopSize: 2,
          GopSizeUnits: "SECONDS",
          GopClosedCadence: 1,
        },
      },
    },
    AudioDescriptions: [
      {
        AudioSourceName: AUDIO_SELECTOR,
        CodecSettings: {
          Codec: "AAC",
          AacSettings: { Bitrate: 128_000, CodingMode: "CODING_MODE_2_0", SampleRate: 48_000 },
        },
      },
    ],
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
      },
    },
  };
}

export function jobSettings(
  template: JobTemplate | null,
  files: { input: string; hlsDestination: string },
): JobSettings {
  const input = template ? template.Settings?.Inputs?.[0] : BUILT_IN_INPUT;
  const groups = template?.Settings?.OutputGroups ?? [BUILT_IN_HLS_GROUP];
  return {
    ...(template ? template.Settings : { TimecodeConfig: { Source: "ZEROBASED" } }),
    Inputs: [{ ...input, FileInput: files.input }],
    OutputGroups: groups.map((group) =>
      isHls(group) ? writeTo(group, files.hlsDestination) : group,
    ),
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
