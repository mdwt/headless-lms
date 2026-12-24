import type { HostedVideo, VideoHost, VideoStatus, VideoUploadInput } from './ports.js';

export interface VideoHostContractHarness {
  host: VideoHost;
  provider: {
    receiveUpload(key: string): void | Promise<void>;
    finishProcessing(key: string, durationSeconds: number | null): void | Promise<void>;
    failProcessing(key: string, reason: string): void | Promise<void>;
    holds(key: string): boolean | Promise<boolean>;
    calls(): number;
  };
  expects: {
    delivery: 'file' | 'hls';
    processes: boolean;
    downloadable: boolean;
    replacesKey: boolean;
  };
}

export interface VideoHostContractCase {
  name: string;
  run(): Promise<void>;
}

export const CONTRACT_UPLOAD: VideoUploadInput = {
  orgId: 'org_1',
  assetId: 'asset_1',
  filename: 'lesson-1.mp4',
  contentType: 'video/mp4',
  size: 1503238553,
  storageKey: 'org/org_1/video/asset_1/lesson-1.mp4',
};

const LINK = { expiresInSeconds: 3600, filename: CONTRACT_UPLOAD.filename };
const DURATION_SECONDS = 780;
const PROTOCOLS = ['put', 'chunked-put', 'tus'];

type Expects = VideoHostContractHarness['expects'];

interface Check {
  name: string;
  applies(expects: Expects): boolean;
  check(harness: VideoHostContractHarness): Promise<void>;
}

const always = () => true;

function video(key: string): HostedVideo {
  return { orgId: CONTRACT_UPLOAD.orgId, assetId: CONTRACT_UPLOAD.assetId, key };
}

function show(value: unknown): string {
  return JSON.stringify(value) ?? String(value);
}

function same(what: string, actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw new Error(`expected ${what} to be ${show(expected)}, got ${show(actual)}`);
  }
}

function filled(what: string, actual: unknown): void {
  if (typeof actual !== 'string' || actual.trim() === '') {
    throw new Error(`expected ${what} to be a non-empty string, got ${show(actual)}`);
  }
}

function inState<S extends VideoStatus['state']>(
  answer: VideoStatus,
  state: S,
): asserts answer is Extract<VideoStatus, { state: S }> {
  if (answer.state !== state) {
    throw new Error(`expected state ${show(state)}, got ${show(answer)}`);
  }
}

function keyAfter(answer: VideoStatus, key: string): string {
  return ('key' in answer ? answer.key : undefined) ?? key;
}

function inRange(answer: VideoStatus): void {
  if (answer.state !== 'processing' && answer.state !== 'ready') {
    return;
  }
  if (answer.key !== undefined) {
    filled('key', answer.key);
  }
  if (answer.state === 'processing') {
    const { percent } = answer;
    if (percent !== undefined && !(Number.isInteger(percent) && percent >= 0 && percent <= 100)) {
      throw new Error(`expected percent to be a whole number from 0 to 100, got ${percent}`);
    }
    return;
  }
  const { size, durationSeconds } = answer;
  if (size !== undefined && !(Number.isSafeInteger(size) && size >= 0)) {
    throw new Error(`expected size to be a whole number of at least 0, got ${size}`);
  }
  if (durationSeconds !== null && !(Number.isFinite(durationSeconds) && durationSeconds >= 0)) {
    throw new Error(
      `expected durationSeconds to be null or a number of at least 0, got ${durationSeconds}`,
    );
  }
}

async function uploadedVideo({ host, provider }: VideoHostContractHarness) {
  const { key } = await host.createUpload(CONTRACT_UPLOAD);
  await provider.receiveUpload(key);
  const answer = await host.uploaded(video(key));
  return { created: key, key: keyAfter(answer, key), answer };
}

async function playableVideo(harness: VideoHostContractHarness) {
  const { created, key } = await uploadedVideo(harness);
  if (!harness.expects.processes) {
    return { created, key };
  }
  await harness.provider.finishProcessing(key, DURATION_SECONDS);
  const answer = await harness.host.status(video(key));
  inState(answer, 'ready');
  return { created, key: keyAfter(answer, key) };
}

function countedCalls({ provider }: VideoHostContractHarness): number {
  const calls = provider.calls();
  if (!(calls > 0)) {
    throw new Error(
      `expected the harness's calls() to count every request the host sends, to the provider's API and to object storage, got ${show(calls)} after the upload`,
    );
  }
  return calls;
}

const CHECKS: Check[] = [
  {
    name: 'createUpload returns a key and an upload instruction',
    applies: always,
    async check({ host }) {
      const { key, upload } = await host.createUpload(CONTRACT_UPLOAD);
      filled('key', key);
      if (!PROTOCOLS.includes(upload.protocol)) {
        throw new Error(
          `expected upload.protocol to be one of ${show(PROTOCOLS)}, got ${show(upload.protocol)}`,
        );
      }
      if (!(upload.expiresInSeconds > 0)) {
        throw new Error(
          `expected upload.expiresInSeconds to be above 0, got ${show(upload.expiresInSeconds)}`,
        );
      }
    },
  },
  {
    name: 'uploaded answers awaiting-upload before the bytes arrive',
    applies: always,
    async check({ host }) {
      const { key } = await host.createUpload(CONTRACT_UPLOAD);
      inState(await host.uploaded(video(key)), 'awaiting-upload');
    },
  },
  {
    name: 'uploaded answers processing once the bytes arrived',
    applies: ({ processes }) => processes,
    async check(harness) {
      const { answer } = await uploadedVideo(harness);
      inState(answer, 'processing');
    },
  },
  {
    name: 'uploaded answers ready once the bytes arrived',
    applies: ({ processes }) => !processes,
    async check(harness) {
      const { answer } = await uploadedVideo(harness);
      inState(answer, 'ready');
      same('durationSeconds', answer.durationSeconds, null);
    },
  },
  {
    name: 'status answers ready with the duration when processing ends',
    applies: ({ processes }) => processes,
    async check(harness) {
      const { key } = await uploadedVideo(harness);
      await harness.provider.finishProcessing(key, DURATION_SECONDS);
      const answer = await harness.host.status(video(key));
      inState(answer, 'ready');
      same('durationSeconds', answer.durationSeconds, DURATION_SECONDS);
    },
  },
  {
    name: 'status answers ready in range when the provider knows no duration',
    applies: ({ processes }) => processes,
    async check(harness) {
      const { key } = await uploadedVideo(harness);
      await harness.provider.finishProcessing(key, null);
      const answer = await harness.host.status(video(key));
      inState(answer, 'ready');
      inRange(answer);
    },
  },
  {
    name: 'status answers failed with a reason when processing fails',
    applies: ({ processes }) => processes,
    async check(harness) {
      const { key } = await uploadedVideo(harness);
      await harness.provider.failProcessing(key, 'bad input');
      const answer = await harness.host.status(video(key));
      inState(answer, 'failed');
      same('stage', answer.stage, 'processing');
      filled('reason', answer.reason);
    },
  },
  {
    name: 'every answer holds a key, a percent, a size and a duration in range',
    applies: always,
    async check(harness) {
      const { key, answer } = await uploadedVideo(harness);
      inRange(answer);
      if (harness.expects.processes) {
        inRange(await harness.host.status(video(key)));
        await harness.provider.finishProcessing(key, DURATION_SECONDS);
        inRange(await harness.host.status(video(key)));
      }
    },
  },
  {
    name: 'a replaced key is carried by the answer and works for later calls',
    applies: ({ replacesKey }) => replacesKey,
    async check(harness) {
      const { created, key } = await playableVideo(harness);
      if (key === created) {
        throw new Error(`expected an answer to carry a key other than ${show(created)}, none did`);
      }
      inState(await harness.host.status(video(key)), 'ready');
      filled('url', (await harness.host.playback(key, LINK)).url);
      await harness.host.remove(key);
    },
  },
  {
    name: 'uploaded called twice starts one job and answers the same',
    applies: always,
    async check(harness) {
      const { created, key, answer } = await uploadedVideo(harness);
      const again = await harness.host.uploaded(video(created));
      same('the second state', again.state, answer.state);
      same('the second key', keyAfter(again, created), key);
    },
  },
  {
    name: 'remove deletes the video and succeeds again when it is gone',
    applies: always,
    async check(harness) {
      const { key } = await uploadedVideo(harness);
      same('holds(key) after the upload', await harness.provider.holds(key), true);
      await harness.host.remove(key);
      same('holds(key) after the first remove', await harness.provider.holds(key), false);
      await harness.host.remove(key);
      same('holds(key) after the second remove', await harness.provider.holds(key), false);
    },
  },
  {
    name: 'remove deletes a video that is ready',
    applies: always,
    async check(harness) {
      const { key } = await playableVideo(harness);
      same('holds(key) once the video is ready', await harness.provider.holds(key), true);
      await harness.host.remove(key);
      same('holds(key) after the remove', await harness.provider.holds(key), false);
    },
  },
  {
    name: 'playback signs a link of the expected delivery without a network call',
    applies: always,
    async check(harness) {
      const { key } = await playableVideo(harness);
      const before = countedCalls(harness);
      const { url, delivery } = await harness.host.playback(key, LINK);
      same('delivery', delivery, harness.expects.delivery);
      filled('url', url);
      same('the number of provider calls', harness.provider.calls(), before);
    },
  },
  {
    name: 'download signs a link without a network call',
    applies: ({ downloadable }) => downloadable,
    async check(harness) {
      const { key } = await playableVideo(harness);
      const before = countedCalls(harness);
      filled('the download link', await harness.host.download?.(key, LINK));
      same('the number of provider calls', harness.provider.calls(), before);
    },
  },
  {
    name: 'has no download',
    applies: ({ downloadable }) => !downloadable,
    async check({ host }) {
      if (host.download !== undefined) {
        throw new Error('expected download to be undefined, got a method');
      }
    },
  },
];

export function videoHostContract(setup: () => VideoHostContractHarness): VideoHostContractCase[] {
  const { expects } = setup();
  return CHECKS.filter(({ applies }) => applies(expects)).map(({ name, check }) => ({
    name,
    async run() {
      try {
        await check(setup());
      } catch (cause) {
        const difference = cause instanceof Error ? cause.message : String(cause);
        throw new Error(`${name}: ${difference}`, { cause });
      }
    },
  }));
}
