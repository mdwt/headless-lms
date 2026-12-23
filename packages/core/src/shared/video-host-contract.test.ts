import { describe, expect, it } from 'vitest';
import type { HostedVideo, VideoHost, VideoStatus } from './ports.js';
import { videoHostContract, type VideoHostContractHarness } from './video-host-contract.js';

type Provider = {
  uploads: Set<string>;
  jobs: Map<string, { state: 'running' | 'done' | 'broken'; duration: number | null; why: string }>;
  calls: number;
};

function encodingHost(options: { signsRemotely?: boolean } = {}): VideoHostContractHarness {
  const provider: Provider = { uploads: new Set(), jobs: new Map(), calls: 0 };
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
      },
      failProcessing: (key, why) => {
        provider.jobs.set(jobOf(key), { state: 'broken', duration: null, why });
      },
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
      calls: () => calls,
    },
    expects: { delivery: 'file', processes: false, downloadable: true, replacesKey: false },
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
    const name = 'playback signs a link of the expected delivery without a network call';
    const playback = videoHostContract(() => encodingHost({ signsRemotely: true })).find(
      (contractCase) => contractCase.name === name,
    );
    await expect(playback?.run()).rejects.toThrow(name);
  });

  it('names its cases', () => {
    expect(videoHostContract(() => encodingHost()).map(({ name }) => name)).toEqual([
      'createUpload returns a key and an upload instruction',
      'uploaded answers awaiting-upload before the bytes arrive',
      'uploaded answers processing once the bytes arrived',
      'status answers ready with the duration when processing ends',
      'status answers failed with a reason when processing fails',
      'a replaced key is carried by the answer and works for later calls',
      'uploaded called twice starts one job and answers the same',
      'remove deletes the video and succeeds again when it is gone',
      'playback signs a link of the expected delivery without a network call',
      'has no download',
    ]);
    expect(videoHostContract(fileHost).map(({ name }) => name)).toEqual([
      'createUpload returns a key and an upload instruction',
      'uploaded answers awaiting-upload before the bytes arrive',
      'uploaded answers ready once the bytes arrived',
      'uploaded called twice starts one job and answers the same',
      'remove deletes the video and succeeds again when it is gone',
      'playback signs a link of the expected delivery without a network call',
      'download signs a link without a network call',
    ]);
  });
});
