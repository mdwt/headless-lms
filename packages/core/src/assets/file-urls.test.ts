import { describe, expect, it, vi } from 'vitest';
import { createCapturingLogger } from '../shared/logger.js';
import type { VideoHost, VideoPlayback } from '../shared/ports.js';
import { createAssetLinks } from './file-urls.js';

const noVideo = { hosts: [] };

function host<Methods extends Partial<VideoHost>>(id: string, methods: Methods) {
  return {
    id,
    createUpload: vi.fn(),
    uploaded: vi.fn(),
    status: vi.fn(),
    remove: vi.fn(),
    ...methods,
  };
}

function videoLinks() {
  const storage = host('storage', {
    playback: vi.fn(async (): Promise<VideoPlayback> => ({
      url: 'https://storage/shown',
      delivery: 'file',
    })),
    download: vi.fn(async () => 'https://storage/saved'),
  });
  const cloudflare = host('cloudflare', {
    playback: vi.fn(async (): Promise<VideoPlayback> => ({
      url: 'https://stream/uid_1.m3u8',
      delivery: 'hls',
    })),
  });
  const { logger, entries } = createCapturingLogger();
  const presignDownload = vi.fn(async () => 'https://storage/presigned');
  const links = createAssetLinks({ presignDownload }, 21600, {
    hosts: [storage, cloudflare],
    logger,
  });
  return { links, storage, cloudflare, entries, presignDownload };
}

describe('createAssetLinks', () => {
  it('signs a link that shows the file, for the configured lifetime', async () => {
    const presignDownload = vi.fn(async () => 'https://storage/shown');
    const links = createAssetLinks({ presignDownload }, 3600, noVideo);

    await expect(links.sign('org/org_1/image/ast_1/logo.png')).resolves.toBe(
      'https://storage/shown',
    );
    expect(presignDownload).toHaveBeenCalledWith({
      key: 'org/org_1/image/ast_1/logo.png',
      expiresInSeconds: 3600,
    });
  });

  it('signs a link that downloads the file under a name', async () => {
    const presignDownload = vi.fn(async () => 'https://storage/saved');
    const links = createAssetLinks({ presignDownload }, 600, noVideo);

    await expect(links.sign('org/org_1/document/ast_2/a.pdf', 'Workbook.pdf')).resolves.toBe(
      'https://storage/saved',
    );
    expect(presignDownload).toHaveBeenCalledWith({
      key: 'org/org_1/document/ast_2/a.pdf',
      expiresInSeconds: 600,
      downloadFilename: 'Workbook.pdf',
    });
  });

  it('keeps the file extension when the name it is saved under has none', async () => {
    const presignDownload = vi.fn(
      async (_input: { key: string; downloadFilename?: string }) => 'https://storage/saved',
    );
    const links = createAssetLinks({ presignDownload }, 600, noVideo);

    await links.sign('org/org_1/document/ast_2/pricing.pdf', 'Pricing part 3');
    await links.sign('org/org_1/document/ast_3/sheet.CSV', 'Sheet.csv');
    await links.sign('org/org_1/document/ast_4/notes', 'Notes');

    expect(presignDownload.mock.calls.map(([input]) => input.downloadFilename)).toEqual([
      'Pricing part 3.pdf',
      'Sheet.csv',
      'Notes',
    ]);
  });

  it("video signs through the asset's host with the link lifetime", async () => {
    const { links, storage, cloudflare, presignDownload } = videoLinks();

    await expect(links.video({ id: 'asset_1', host: 'cloudflare', key: 'uid_1' })).resolves.toEqual(
      { url: 'https://stream/uid_1.m3u8', delivery: 'hls' },
    );
    expect(cloudflare.playback).toHaveBeenCalledWith('uid_1', {
      expiresInSeconds: 21600,
    });
    expect(storage.playback).not.toHaveBeenCalled();
    expect(presignDownload).not.toHaveBeenCalled();
  });

  it('video passes the filename as saveAs and never derives one from the key', async () => {
    const { links, storage } = videoLinks();
    const file = { id: 'asset_1', host: 'storage', key: 'org/org_1/video/asset_1/lesson-1.mp4' };

    await links.video(file, 'lesson-1.mp4');
    await links.video(file, 'Lesson one');
    await links.video(file);

    expect(storage.playback.mock.calls).toEqual([
      [file.key, { expiresInSeconds: 21600, filename: 'lesson-1.mp4' }],
      [file.key, { expiresInSeconds: 21600, filename: 'Lesson one' }],
      [file.key, { expiresInSeconds: 21600 }],
    ]);
    expect(storage.playback.mock.lastCall?.at(1)).not.toHaveProperty('filename');
  });

  it('videoDownload is null for a host without a file', async () => {
    const { links, entries } = videoLinks();

    await expect(
      links.videoDownload({ id: 'asset_1', host: 'cloudflare', key: 'uid_1' }, 'lesson-1.mp4'),
    ).resolves.toBeNull();
    expect(entries).toEqual([]);
  });

  it('videoDownload signs through a host that has one', async () => {
    const { links, storage } = videoLinks();
    const key = 'org/org_1/video/asset_1/lesson-1.mp4';

    await expect(
      links.videoDownload({ id: 'asset_1', host: 'storage', key }, 'lesson-1.mp4'),
    ).resolves.toBe('https://storage/saved');
    expect(storage.download).toHaveBeenCalledWith(key, {
      expiresInSeconds: 21600,
      filename: 'lesson-1.mp4',
    });
  });

  it('a host that is not wired fails and logs the asset and the host', async () => {
    const file = { id: 'asset_1', host: 'mux', key: 'playback_1' };
    const logged = [
      {
        level: 'error',
        msg: expect.any(String),
        meta: { assetId: 'asset_1', host: 'mux' },
      },
    ];

    const played = videoLinks();
    await expect(played.links.video(file)).rejects.toThrow('mux');
    expect(played.entries).toEqual(logged);

    const saved = videoLinks();
    await expect(saved.links.videoDownload(file, 'lesson-1.mp4')).rejects.toThrow('mux');
    expect(saved.entries).toEqual(logged);
  });

  it('a wired host whose signing throws fails and logs the asset, the host and the reason', async () => {
    const { logger, entries } = createCapturingLogger();
    const refuse = vi.fn((): never => {
      throw new Error('no signing key');
    });
    const bunny = host('bunny', { playback: refuse, download: refuse });
    const links = createAssetLinks({ presignDownload: vi.fn() }, 21600, { hosts: [bunny], logger });
    const file = { id: 'asset_1', host: 'bunny', key: 'guid_1' };
    const logged = {
      level: 'error',
      msg: expect.any(String),
      meta: { assetId: 'asset_1', host: 'bunny', error: 'no signing key' },
    };

    await expect(links.video(file)).rejects.toThrow('no signing key');
    expect(entries).toEqual([logged]);
    await expect(links.videoDownload(file, 'lesson-1.mp4')).rejects.toThrow('no signing key');
    expect(entries).toEqual([logged, logged]);
  });

  it('downloadableHosts lists the hosts that hand out their file', () => {
    expect(videoLinks().links.downloadableHosts()).toEqual(['storage']);
  });
});
