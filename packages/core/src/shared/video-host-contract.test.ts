import { describe, expect, expectTypeOf, it } from 'vitest';
import type { HostedVideo, VideoHost, VideoStatus } from './ports.js';
import { videoHostContract, type VideoHostContractHarness } from './video-host-contract.js';

type Provider = {
  uploads: Set<string>;
  outputs: Set<string>;
  jobs: Map<string, { state: 'running' | 'done' | 'broken'; duration: number | null; why: string }>;
  calls: number;
};

function encodingHost(
  options: { signsRemotely?: boolean; keepsOutput?: boolean } = {},
): VideoHostContractHarness {
  const provider: Provider = {
    uploads: new Set(),
    outputs: new Set(),
    jobs: new Map(),
    calls: 0,
  };
  const jobOf = (key: string) => key.replace(/^(upload|asset):/, '');

  async function read({ key }: HostedVideo): Promise<VideoStatus> {
    provider.calls += 1;
    const id = jobOf(key);
    if (!provider.uploads.has(id)) {
      return key.startsWith('asset:')
        ? { state: 'failed', stage: 'missing', reason: 'The provider no longer has the video' }
        : { state: 'awaiting-upload' };
    }
    const job = provider.jobs.get(id) ?? { state: 'running', duration: null, why: '' };
    provider.jobs.set(id, job);
    const replaced = `asset:${id}`;
    if (job.state === 'running') {
      return { state: 'processing', key: replaced };
    }
    if (job.state === 'broken') {
      return { state: 'failed', stage: 'processing', reason: job.why };
    }
    return { state: 'ready', key: replaced, durationSeconds: job.duration };
  }

  const host: VideoHost = {
    id: 'encoding',
    async createUpload(input) {
      provider.calls += 1;
      return {
        key: `upload:${input.assetId}`,
        upload: {
          protocol: 'chunked-put',
          url: `https://provider.test/${input.assetId}`,
          chunkSize: 1024,
          expiresInSeconds: 600,
        },
      };
    },
    uploaded: read,
    status: read,
    async playback(key) {
      if (options.signsRemotely) {
        provider.calls += 1;
      }
      return { url: `https://stream.test/${jobOf(key)}.m3u8?token=t`, delivery: 'hls' };
    },
    async remove(key) {
      provider.calls += 1;
      provider.uploads.delete(jobOf(key));
      provider.jobs.delete(jobOf(key));
      if (!options.keepsOutput) {
        provider.outputs.delete(jobOf(key));
      }
    },
  };

  return {
    host,
    provider: {
      receiveUpload: (key) => {
        provider.uploads.add(jobOf(key));
      },
      finishProcessing: (key, duration) => {
        provider.jobs.set(jobOf(key), { state: 'done', duration, why: '' });
        provider.outputs.add(jobOf(key));
      },
      failProcessing: (key, why) => {
        provider.jobs.set(jobOf(key), { state: 'broken', duration: null, why });
      },
      holds: (key) => provider.uploads.has(jobOf(key)) || provider.outputs.has(jobOf(key)),
      calls: () => provider.calls,
    },
    expects: { delivery: 'hls', processes: true, downloadable: false, replacesKey: true },
  };
}

function fileHost(): VideoHostContractHarness {
  const files = new Set<string>();
  let calls = 0;

  async function read({ key }: HostedVideo): Promise<VideoStatus> {
    calls += 1;
    return files.has(key)
      ? { state: 'ready', size: 10, contentType: 'video/mp4', durationSeconds: null }
      : { state: 'awaiting-upload' };
  }

  return {
    host: {
      id: 'file',
      async createUpload(input) {
        return {
          key: input.storageKey,
          upload: {
            protocol: 'put',
            url: `https://files.test/${input.storageKey}`,
            headers: { 'Content-Type': input.contentType },
            expiresInSeconds: 300,
          },
        };
      },
      uploaded: read,
      status: read,
      async playback(key) {
        return { url: `https://files.test/${key}?signed`, delivery: 'file' };
      },
      async download(key, { filename }) {
        return `https://files.test/${key}?download=${filename}`;
      },
      async remove(key) {
        calls += 1;
        files.delete(key);
      },
    },
    provider: {
      receiveUpload: (key) => {
        files.add(key);
      },
      finishProcessing: () => {},
      failProcessing: () => {},
      holds: (key) => files.has(key),
      calls: () => calls,
    },
    expects: { delivery: 'file', processes: false, downloadable: true, replacesKey: false },
  };
}

const REMOVE = 'remove deletes the video and succeeds again when it is gone';
const REMOVE_READY = 'remove deletes a video that is ready';
const PLAYBACK = 'playback signs a link of the expected delivery without a network call';
const IN_RANGE = 'every answer holds a key, a percent, a size and a duration in range';
const UNKNOWN_DURATION = 'status answers ready in range when the provider knows no duration';
const DOWNLOAD = 'download signs a link without a network call';

async function runCase(name: string, setup: () => VideoHostContractHarness): Promise<void> {
  const contractCase = videoHostContract(setup).find((each) => each.name === name);
  if (!contractCase) {
    throw new Error(`no case is named ${name}`);
  }
  await contractCase.run();
}

function answering(change: (answer: VideoStatus) => VideoStatus): VideoHostContractHarness {
  const { host, provider, expects } = encodingHost();
  return {
    host: {
      ...host,
      uploaded: async (video) => change(await host.uploaded(video)),
      status: async (video) => change(await host.status(video)),
    },
    provider,
    expects,
  };
}

describe('videoHostContract', () => {
  it('every case passes for a host that processes, replaces its key and has no download', async () => {
    for (const contractCase of videoHostContract(() => encodingHost())) {
      await expect(contractCase.run(), contractCase.name).resolves.toBeUndefined();
    }
  });

  it('every case passes for a host that is ready at once and hands out its file', async () => {
    for (const contractCase of videoHostContract(fileHost)) {
      await expect(contractCase.run(), contractCase.name).resolves.toBeUndefined();
    }
  });

  it('the playback case fails for a host that calls its provider while signing', async () => {
    await expect(runCase(PLAYBACK, () => encodingHost({ signsRemotely: true }))).rejects.toThrow(
      'the number of provider calls',
    );
  });

  it.each([PLAYBACK, DOWNLOAD])('"%s" fails when calls() counts nothing', async (name) => {
    const uncounted = () => {
      const { host, provider, expects } = fileHost();
      return { host, provider: { ...provider, calls: () => 0 }, expects };
    };
    await expect(runCase(name, uncounted)).rejects.toThrow(
      'calls() to count every request the host sends',
    );
  });

  it.each([
    ['processes', () => encodingHost()],
    ['is ready at once', fileHost],
  ])('the remove case fails for a host that %s and removes nothing', async (_, setup) => {
    const keeping = () => {
      const { host, provider, expects } = setup();
      return { host: { ...host, remove: async () => {} }, provider, expects };
    };
    await expect(runCase(REMOVE, keeping)).rejects.toThrow(
      'expected holds(key) after the first remove to be false, got true',
    );
  });

  it('the remove case fails when holds() never finds the video', async () => {
    const blind = () => {
      const { host, provider, expects } = fileHost();
      return { host, provider: { ...provider, holds: () => false }, expects };
    };
    await expect(runCase(REMOVE, blind)).rejects.toThrow(
      'expected holds(key) after the upload to be true, got false',
    );
  });

  it('only the ready remove case fails for a host that keeps what processing produced', async () => {
    const keeping = () => encodingHost({ keepsOutput: true });
    await expect(runCase(REMOVE, keeping)).resolves.toBeUndefined();
    await expect(runCase(REMOVE_READY, keeping)).rejects.toThrow(
      'expected holds(key) after the remove to be false, got true',
    );
  });

  it.each([
    ['processes', () => encodingHost()],
    ['is ready at once', fileHost],
  ])('both remove cases pass for a host that %s and removes everything', async (_, setup) => {
    await expect(runCase(REMOVE, setup)).resolves.toBeUndefined();
    await expect(runCase(REMOVE_READY, setup)).resolves.toBeUndefined();
  });

  it.each<[string, Partial<Extract<VideoStatus, { state: 'processing' }>>, string]>([
    ['a fractional percent', { percent: 33.3 }, 'percent'],
    ['a percent over 100', { percent: 101 }, 'percent'],
    ['a percent below 0', { percent: -1 }, 'percent'],
    ['an empty key', { key: '' }, 'key'],
  ])('the range case fails for a processing answer with %s', async (_name, wrong, figure) => {
    await expect(
      runCase(IN_RANGE, () =>
        answering((answer) => (answer.state === 'processing' ? { ...answer, ...wrong } : answer)),
      ),
    ).rejects.toThrow(`expected ${figure} to be`);
  });

  it.each<[string, Partial<Extract<VideoStatus, { state: 'ready' }>>, string]>([
    ['a negative duration', { durationSeconds: -1 }, 'durationSeconds'],
    ['a duration that is not a number', { durationSeconds: Number.NaN }, 'durationSeconds'],
    ['a fractional size', { size: 10.5 }, 'size'],
    ['a negative size', { size: -1 }, 'size'],
    ['an empty key', { key: '' }, 'key'],
  ])('the range cases fail for a ready answer with %s', async (_name, wrong, figure) => {
    const setup = () =>
      answering((answer) => (answer.state === 'ready' ? { ...answer, ...wrong } : answer));
    await expect(runCase(IN_RANGE, setup)).rejects.toThrow(`expected ${figure} to be`);
    await expect(runCase(UNKNOWN_DURATION, setup)).rejects.toThrow(`expected ${figure} to be`);
  });

  it('takes a synchronous setup only', () => {
    expectTypeOf(videoHostContract).parameter(0).returns.toEqualTypeOf<VideoHostContractHarness>();
  });

  it('names its cases', () => {
    expect(videoHostContract(() => encodingHost()).map(({ name }) => name)).toEqual([
      'createUpload returns a key and an upload instruction',
      'uploaded answers awaiting-upload before the bytes arrive',
      'uploaded answers processing once the bytes arrived',
      'status answers ready with the duration when processing ends',
      UNKNOWN_DURATION,
      'status answers failed with a reason when processing fails',
      IN_RANGE,
      'a replaced key is carried by the answer and works for later calls',
      'uploaded called twice starts one job and answers the same',
      'remove deletes the video and succeeds again when it is gone',
      'remove deletes a video that is ready',
      'playback signs a link of the expected delivery without a network call',
      'has no download',
    ]);
    expect(videoHostContract(fileHost).map(({ name }) => name)).toEqual([
      'createUpload returns a key and an upload instruction',
      'uploaded answers awaiting-upload before the bytes arrive',
      'uploaded answers ready once the bytes arrived',
      IN_RANGE,
      'uploaded called twice starts one job and answers the same',
      'remove deletes the video and succeeds again when it is gone',
      'remove deletes a video that is ready',
      'playback signs a link of the expected delivery without a network call',
      'download signs a link without a network call',
    ]);
  });
});
