import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { createFileUrls } from './file-urls.js';
import { assetsJobs, VIDEOS_REMOVE_JOB, VIDEOS_REPORT_USAGE_JOB } from './jobs.js';
import { AssetsServiceImpl, firstOfDay, kindOf } from './service.js';
import type { AssetsRepository, AssetsUnitOfWork, LibraryVideo } from './ports.js';
import type { Asset, AssetUsageReport } from './model.js';
import {
  InvalidVideoNotificationError,
  VideoUploadRefusedError,
  type HostedVideo,
  type NewDomainEvent,
  type ObjectStorage,
  type OutboxAppender,
  type Scheduler,
  type VideoHost,
  type VideoNotification,
  type VideoStatus,
} from '../shared/ports.js';
import { createCapturingLogger } from '../shared/logger.js';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  UnavailableError,
} from '../shared/errors.js';
import { actorWith } from '../organizations/index.js';
import type { AssetUse, ContentType, VideoUsage } from '../types/index.js';

const ITEMS: Record<string, ContentType> = {
  crs_1: 'course',
  crs_2: 'course',
  dl_1: 'download',
  cmy_1: 'community',
  evn_1: 'event',
};

const onStorage = {
  host: 'storage',
  durationSeconds: null,
  failureReason: null,
  processingPercent: null,
  uploadExpiresAt: null,
  checkedAt: null,
};

function admin(id = 'ou_admin', orgId = 'org-1') {
  return actorWith({ id, orgId, org: ['media:read', 'media:write', 'media:delete'] });
}

function uploader(id: string, orgId = 'org-1') {
  return actorWith({ id, orgId });
}

const IMAGE_BYTES: Record<string, Uint8Array> = {
  'image/png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]),
  'image/jpeg': new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
  'image/gif': new TextEncoder().encode('GIF89a\x01\x00\x01\x00'),
  'image/webp': new TextEncoder().encode('RIFF\x24\x00\x00\x00WEBPVP8 '),
  'image/avif': new Uint8Array([
    0,
    0,
    0,
    0x20,
    ...new TextEncoder().encode('ftypmif1\0\0\0\0mif1miafavifMA1B'),
  ]),
};

function fakeStorage(
  stat: { size: number; contentType: string } = { size: 42, contentType: 'video/mp4' },
  head: Uint8Array = IMAGE_BYTES[stat.contentType] ?? new Uint8Array(),
) {
  const storage: ObjectStorage = {
    uploadExpirySeconds: 300,
    presignUpload: vi.fn(async ({ key }) => ({
      url: `https://storage/${key}`,
      method: 'PUT' as const,
      key,
      expiresInSeconds: 300,
      headers: {},
    })),
    presignDownload: vi.fn(async () => 'https://storage/download'),
    stat: vi.fn(async (key: string) => ({ key, ...stat })),
    readStart: vi.fn(async (_key: string, length: number) => head.subarray(0, length)),
    list: vi.fn(async () => []),
    copy: vi.fn(async () => {}),
    publish: vi.fn(async () => {}),
    publicUrl: (key: string) => `https://cdn.test/${key}`,
    remove: vi.fn(async () => {}),
  };
  return storage;
}

function storageHost(storage: ObjectStorage) {
  const stored = async ({ key }: HostedVideo): Promise<VideoStatus> => {
    const object = await storage.stat(key);
    return object
      ? {
          state: 'ready',
          size: object.size,
          contentType: object.contentType,
          durationSeconds: null,
        }
      : { state: 'awaiting-upload' };
  };
  return {
    id: 'storage',
    createUpload: vi.fn(async ({ storageKey, contentType }) => {
      const { url, headers, expiresInSeconds } = await storage.presignUpload({
        key: storageKey,
        contentType,
      });
      return {
        key: storageKey,
        upload: { protocol: 'put' as const, url, headers, expiresInSeconds },
      };
    }),
    uploaded: vi.fn(stored),
    status: vi.fn(stored),
    playback: vi.fn(async () => ({ url: 'https://storage/play', delivery: 'file' as const })),
    download: vi.fn(async () => 'https://storage/download'),
    remove: vi.fn(async (key: string) => storage.remove(key)),
  } satisfies VideoHost;
}

function onStorageHost(storage: ObjectStorage) {
  return {
    storage,
    hosts: [storageHost(storage)],
    activeHost: 'storage',
    scheduler: { at: async () => {} },
  };
}

function fakeRepo(referenced: Set<string> = new Set()) {
  const assets: Asset[] = [];
  const underWay = (a: Asset) => a.status === 'pending' || a.status === 'processing';
  const move = (
    orgId: string,
    id: string,
    from: (asset: Asset) => boolean,
    patch: Partial<Asset>,
  ): Asset | null => {
    const asset = assets.find((a) => a.orgId === orgId && a.id === id && from(a));
    return asset ? { ...Object.assign(asset, patch) } : null;
  };
  const repo: AssetsRepository = {
    async insert(_orgId, asset) {
      assets.push({ ...asset });
      return asset;
    },
    async findById(_orgId, id) {
      const asset = assets.find((a) => a.id === id);
      return asset ? { ...asset } : null;
    },
    async findByIds(_orgId, ids) {
      return assets.filter((a) => ids.includes(a.id)).map((a) => ({ ...a }));
    },
    async markReady(_orgId, id, patch) {
      const asset = assets.find((a) => a.id === id && a.status === 'pending');
      if (!asset) {
        return null;
      }
      Object.assign(asset, patch, { status: 'ready' });
      return { ...asset };
    },
    async delete(_orgId, id) {
      if (referenced.has(id)) {
        throw new ConflictError('This file is still in use');
      }
      const i = assets.findIndex((a) => a.id === id);
      return i < 0 ? null : (assets.splice(i, 1)[0] ?? null);
    },
    async listMemberUploadsBefore(_orgId, before) {
      return assets.filter((a) => a.source === 'member' && a.createdAt < before);
    },
    async heldKeys(_orgId, keys) {
      return keys.filter((key) => assets.some((a) => a.key === key));
    },
    async libraryVideos(orgId) {
      return assets
        .filter((a) => a.orgId === orgId && a.kind === 'video' && a.source === 'library')
        .map(({ host, key }) => ({ host, key }));
    },
    async hostCounts() {
      const counts = new Map<string, number>();
      for (const { host } of assets) {
        counts.set(host, (counts.get(host) ?? 0) + 1);
      }
      return [...counts].map(([host, count]) => ({ host, count }));
    },
    markChecked: vi.fn(async (orgId: string, id: string, at: Date) => {
      move(orgId, id, () => true, { checkedAt: at });
    }),
    startProcessing: vi.fn(
      async (orgId: string, id: string, patch: { key: string; percent: number | null }) =>
        move(orgId, id, (a) => a.status === 'pending', {
          status: 'processing',
          key: patch.key,
          processingPercent: patch.percent,
        }),
    ),
    raisePercent: vi.fn(async (orgId: string, id: string, percent: number) =>
      move(
        orgId,
        id,
        (a) =>
          a.status === 'processing' &&
          (a.processingPercent === null || a.processingPercent < percent),
        { processingPercent: percent },
      ),
    ),
    replaceKey: vi.fn(async (orgId: string, id: string, key: string) => {
      move(orgId, id, underWay, { key });
    }),
    markVideoReady: vi.fn(
      async (
        orgId: string,
        id: string,
        patch: Pick<Asset, 'key' | 'size' | 'contentType' | 'durationSeconds'>,
      ) => move(orgId, id, underWay, { ...patch, status: 'ready', processingPercent: null }),
    ),
    markFailed: vi.fn(async (orgId: string, id: string, reason: string, fromReady: boolean) =>
      move(orgId, id, (a) => underWay(a) || (fromReady && a.status === 'ready'), {
        status: 'failed',
        failureReason: reason,
        processingPercent: null,
      }),
    ),
    expireUpload: vi.fn(async (orgId: string, id: string, reason: string) =>
      move(orgId, id, (a) => a.status === 'pending', {
        status: 'failed',
        failureReason: reason,
        processingPercent: null,
      }),
    ),
    dueVideos: vi.fn(async () => []),
    findByHostKey: vi.fn(async (host: string, key: string) => {
      const asset = assets.find((a) => a.host === host && a.key === key);
      return asset ? { ...asset } : null;
    }),
    videoUsageByOrg: vi.fn(async () => []),
    insertUsageReport: vi.fn(async () => true),
    firstUsageDay: vi.fn(async (): Promise<string | null> => null),
    reportedUsageDays: vi.fn(async (): Promise<string[]> => []),
    unreadUsage: vi.fn(async (): Promise<AssetUsageReport[]> => []),
    markUsageRead: vi.fn(async () => true),
  };
  const content = {
    contentTypeOf: async (_orgId: string, contentId: string) => ITEMS[contentId] ?? null,
  };
  const usage = {
    assetsInUse: vi.fn(async (_orgId: string, ids: string[]) =>
      ids.filter((id) => referenced.has(id)),
    ),
  };
  const uses = { assetUses: vi.fn(async (): Promise<AssetUse[]> => []) };
  const readers = { content: () => content, usage: () => [usage], uses: () => uses };

  return { repo, assets, readers, usage };
}

const noUses = { assetUses: async (): Promise<AssetUse[]> => [] };

function fakeUow(repo: AssetsRepository) {
  const appended: NewDomainEvent[] = [];
  const append = vi.fn(async (events: NewDomainEvent[]) => {
    appended.push(...events);
  });
  const outbox: OutboxAppender = { append };
  const uow: AssetsUnitOfWork = {
    run: (fn) => fn({ assets: repo, outbox }),
  };
  return { uow, appended };
}

function service(overrides: Partial<ConstructorParameters<typeof AssetsServiceImpl>[0]> = {}) {
  const { repo, assets, readers } = fakeRepo();
  const { uow, appended } = fakeUow(repo);
  const storage = overrides.storage ?? fakeStorage();
  const svc = new AssetsServiceImpl({
    repo,
    uow,
    ...readers,
    memberImageMaxBytes: 1000,
    memberFileMaxBytes: 4000,
    ...onStorageHost(storage),
    ...overrides,
  });
  return { svc, repo, assets, appended, storage };
}

describe('kindOf', () => {
  it('derives the media class from the content type', () => {
    expect(kindOf('image/png')).toBe('image');
    expect(kindOf('IMAGE/JPEG')).toBe('image');
    expect(kindOf('video/mp4')).toBe('video');
    expect(kindOf('audio/mpeg')).toBe('audio');
    expect(kindOf('application/pdf')).toBe('document');
    expect(kindOf('')).toBe('document');
  });
});

describe('AssetsService', () => {
  it('logs upload request, confirm, and removal and strips the key from public data', async () => {
    const { logger, entries } = createCapturingLogger();
    const { svc, appended } = service({ logger });

    const ticket = await svc.requestUpload(
      { filename: 'a.mp4', contentType: 'video/mp4', size: 42 },
      admin('ou_1'),
    );
    expect(ticket.asset.kind).toBe('video');
    expect(ticket.asset.source).toBe('library');
    await svc.confirm(ticket.asset.id, admin());
    await svc.remove(ticket.asset.id, admin());

    expect(entries.filter((e) => e.level === 'info').map((e) => e.msg)).toEqual([
      'asset upload requested',
      'video ready',
      'asset removed',
    ]);
    expect(appended.map((e) => e.type)).toEqual(['asset.created', 'asset.ready', 'asset.deleted']);
    expect(appended[0]?.data).toMatchObject({
      id: ticket.asset.id,
      status: 'pending',
      ...onStorage,
      uploadExpiresAt: expect.any(Date),
    });
  });

  it('registers a library upload by default and a member upload on request', async () => {
    const { svc, assets } = service();
    await svc.requestUpload(
      { filename: 'a.mp4', contentType: 'video/mp4', size: 42 },
      admin('ou_1'),
    );
    await svc.requestUpload(
      { source: 'library', filename: 'b.mp4', contentType: 'video/mp4', size: 42 },
      admin('ou_1'),
    );
    await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_2'),
    );

    expect(assets.map((a) => [a.source, a.uploadedBy, a.contentId])).toEqual([
      ['library', 'ou_1', null],
      ['library', 'ou_1', null],
      ['member', 'ou_2', null],
    ]);
  });

  it('refuses a member upload for a content item', async () => {
    const { svc, assets } = service();

    await expect(
      svc.requestUpload(
        { source: 'member', filename: 'me.png', contentType: 'image/png', contentId: 'crs_1' },
        admin(),
      ),
    ).rejects.toThrow(new InvalidInputError('A member upload is not for a content item'));
    expect(assets).toEqual([]);
  });

  it('takes a member upload of any type, and files only a raster image as an image', async () => {
    const { svc } = service();
    const kinds: Record<string, string> = {
      'image/png': 'image',
      'image/jpeg': 'image',
      'image/gif': 'image',
      'image/webp': 'image',
      'image/avif': 'image',
      'image/svg+xml': 'document',
      'image/tiff': 'document',
      'application/pdf': 'document',
      'application/zip': 'document',
      'video/mp4': 'video',
      'audio/mpeg': 'audio',
    };
    for (const [contentType, kind] of Object.entries(kinds)) {
      const ticket = await svc.requestUpload(
        { source: 'member', filename: 'a', contentType },
        uploader('ou_1'),
      );
      expect([contentType, ticket.asset.kind]).toEqual([contentType, kind]);
    }
  });

  it('finalizes an SVG member upload as a file, never as an image', async () => {
    const { svc } = service({ storage: fakeStorage({ size: 10, contentType: 'image/svg+xml' }) });
    const ticket = await svc.requestUpload(
      { source: 'member', filename: 'me.svg', contentType: 'image/svg+xml' },
      uploader('ou_1'),
    );
    const confirmed = await svc.confirm(ticket.asset.id, uploader('ou_1'));
    expect(confirmed).toMatchObject({ status: 'ready', kind: 'document' });
    expect(await svc.ownsImage('org-1', ticket.asset.id, 'ou_1')).toBe(false);
    expect(await svc.ownsUpload('org-1', ticket.asset.id, 'ou_1')).toBe(true);
  });

  it('owns only a ready member image uploaded by that org user', async () => {
    const { svc } = service({ storage: fakeStorage({ size: 10, contentType: 'image/png' }) });
    const video = await svc.requestUpload(
      { filename: 'a.mp4', contentType: 'video/mp4', size: 42 },
      admin('ou_1'),
    );
    const image = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );

    expect(image.asset.kind).toBe('image');
    expect(image.asset.source).toBe('member');
    expect(image.asset.uploadedBy).toBe('ou_1');
    expect(await svc.ownsImage('org-1', image.asset.id, 'ou_1')).toBe(false);
    await expect(svc.confirm(image.asset.id, uploader('ou_2'))).rejects.toThrow(NotFoundError);
    await expect(svc.confirm(video.asset.id, uploader('ou_1'))).rejects.toThrow(ForbiddenError);
    const confirmed = await svc.confirm(image.asset.id, uploader('ou_1'));
    expect(confirmed?.status).toBe('ready');
    expect(await svc.ownsImage('org-1', image.asset.id, 'ou_1')).toBe(true);
    expect(await svc.ownsImage('org-1', image.asset.id, 'ou_2')).toBe(false);
    expect(await svc.ownsImage('org-1', video.asset.id, 'ou_1')).toBe(false);
  });

  it('holds a member file to the file limit and an image to the image limit', async () => {
    const { svc } = service({
      storage: fakeStorage({ size: 3000, contentType: 'application/pdf' }),
    });
    const pdf = await svc.requestUpload(
      { source: 'member', filename: 'notes.pdf', contentType: 'application/pdf' },
      uploader('ou_1'),
    );
    expect(await svc.confirm(pdf.asset.id, uploader('ou_1'))).toMatchObject({ status: 'ready' });

    const big = service({ storage: fakeStorage({ size: 5000, contentType: 'application/pdf' }) });
    const tooBig = await big.svc.requestUpload(
      { source: 'member', filename: 'notes.pdf', contentType: 'application/pdf' },
      uploader('ou_1'),
    );
    await expect(big.svc.confirm(tooBig.asset.id, uploader('ou_1'))).rejects.toThrow(
      new InvalidInputError('This file is over the 3.9 KB limit'),
    );
  });

  it('lists the ready member uploads among ids, and owns any of them for the uploader', async () => {
    const { svc } = service({ storage: fakeStorage({ size: 10, contentType: 'video/mp4' }) });
    const video = await svc.requestUpload(
      { source: 'member', filename: 'clip.mp4', contentType: 'video/mp4' },
      uploader('ou_1'),
    );
    const library = await svc.requestUpload(
      { filename: 'a.mp4', contentType: 'video/mp4', size: 42 },
      admin('ou_1'),
    );
    expect(await svc.memberUploads('org-1', [video.asset.id])).toEqual([]);
    expect(await svc.ownsUpload('org-1', video.asset.id, 'ou_1')).toBe(false);
    await svc.confirm(video.asset.id, uploader('ou_1'));
    await svc.confirm(library.asset.id, admin('ou_1'));
    expect(
      await svc.memberUploads('org-1', [video.asset.id, library.asset.id, 'asset_missing']),
    ).toEqual([
      {
        id: video.asset.id,
        kind: 'video',
        filename: 'clip.mp4',
        contentType: 'video/mp4',
        size: 10,
      },
    ]);
    expect(await svc.ownsUpload('org-1', video.asset.id, 'ou_1')).toBe(true);
    expect(await svc.ownsUpload('org-1', video.asset.id, 'ou_2')).toBe(false);
    expect(await svc.ownsUpload('org-1', library.asset.id, 'ou_1')).toBe(false);
    expect(await svc.ownsImage('org-1', video.asset.id, 'ou_1')).toBe(false);
  });

  it('discards a member upload whose stored bytes are too large or not an image', async () => {
    const big = service({ storage: fakeStorage({ size: 5000, contentType: 'image/png' }) });
    const ticket = await big.svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );
    await expect(big.svc.confirm(ticket.asset.id, uploader('ou_1'))).rejects.toThrow(
      new InvalidInputError('This image is over the 1000 B limit'),
    );
    expect(big.storage.remove).toHaveBeenCalledWith(ticket.asset.key);
    expect(await big.repo.findById('org-1', ticket.asset.id)).toBeNull();
    expect(big.appended.map((e) => e.type)).toEqual(['asset.created', 'asset.deleted']);

    const fake = service({ storage: fakeStorage({ size: 10, contentType: 'application/zip' }) });
    const spoofed = await fake.svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );
    await expect(fake.svc.confirm(spoofed.asset.id, uploader('ou_1'))).rejects.toThrow(
      'The uploaded file is not the declared type',
    );
    expect(await fake.repo.findById('org-1', spoofed.asset.id)).toBeNull();
  });

  const imageTypes = Object.keys(IMAGE_BYTES);

  async function confirmMemberImage(contentType: string, head: Uint8Array) {
    const fake = service({ storage: fakeStorage({ size: 10, contentType }, head) });
    const ticket = await fake.svc.requestUpload(
      { source: 'member', filename: 'me', contentType },
      uploader('ou_1'),
    );
    const confirmed = fake.svc.confirm(ticket.asset.id, uploader('ou_1'));
    return { ...fake, ticket, confirmed };
  }

  it.each(imageTypes)('finalizes a member %s whose bytes are that format', async (type) => {
    const { storage, confirmed } = await confirmMemberImage(type, IMAGE_BYTES[type]!);
    expect(await confirmed).toMatchObject({ status: 'ready', kind: 'image', contentType: type });
    expect(storage.readStart).toHaveBeenCalledWith(expect.stringContaining('/image/'), 64);
  });

  it.each(imageTypes)(
    'discards a member %s whose bytes are another format, as a wrong type',
    async (type) => {
      const other = imageTypes.find((candidate) => candidate !== type)!;
      for (const head of [IMAGE_BYTES[other]!, new TextEncoder().encode('not an image at all')]) {
        const { storage, repo, appended, ticket, confirmed } = await confirmMemberImage(type, head);
        await expect(confirmed).rejects.toThrow(
          new InvalidInputError('The uploaded file is not the declared type'),
        );
        const copied = vi.mocked(storage.copy).mock.calls[0]![0].to;
        expect(storage.remove).toHaveBeenCalledWith(copied);
        expect(storage.remove).toHaveBeenCalledWith(ticket.asset.key);
        expect(await repo.findById('org-1', ticket.asset.id)).toBeNull();
        expect(appended.map((e) => e.type)).toEqual(['asset.created', 'asset.deleted']);
      }
    },
  );

  it.each(imageTypes)('discards a member %s cut short of its signature', async (type) => {
    const bytes = IMAGE_BYTES[type]!;
    const cut = type === 'image/webp' ? 10 : type === 'image/avif' ? 8 : 2;
    const { repo, ticket, confirmed } = await confirmMemberImage(type, bytes.subarray(0, cut));
    await expect(confirmed).rejects.toThrow(
      new InvalidInputError('The uploaded file is not the declared type'),
    );
    expect(await repo.findById('org-1', ticket.asset.id)).toBeNull();
  });

  it('reads no bytes of a member file that is not an image', async () => {
    const { storage, confirmed } = await confirmMemberImage(
      'application/pdf',
      new TextEncoder().encode('anything'),
    );
    expect(await confirmed).toMatchObject({ status: 'ready', kind: 'document' });
    expect(storage.readStart).not.toHaveBeenCalled();
  });

  it('leaves storage untouched when the references refuse the delete', async () => {
    const { repo, assets, readers } = fakeRepo(new Set(['asset_used']));
    const { uow } = fakeUow(repo);
    const storage = fakeStorage();
    const svc = new AssetsServiceImpl({
      ...onStorageHost(storage),
      repo,
      uow,
      ...readers,
      memberImageMaxBytes: 1000,
      memberFileMaxBytes: 4000,
    });
    const now = new Date();
    assets.push({
      orgId: 'org-1',
      id: 'asset_used',
      key: 'org/org-1/image/asset_used/me.png',
      kind: 'image',
      source: 'member',
      filename: 'me.png',
      contentType: 'image/png',
      size: 10,
      status: 'ready',
      uploadedBy: 'ou_1',
      contentId: null,
      ...onStorage,
      createdAt: now,
      updatedAt: now,
    });

    await expect(svc.remove('asset_used', admin())).rejects.toThrow('This file is still in use');
    await expect(svc.remove('asset_used', uploader('ou_1'))).rejects.toThrow(
      'This file is still in use',
    );
    expect(storage.remove).not.toHaveBeenCalled();
    await expect(svc.remove('asset_used', uploader('ou_2'))).rejects.toThrow(ForbiddenError);
  });

  it('refuses removing a file a reader reports in use, though no key refuses it', async () => {
    const { repo, assets } = fakeRepo();
    const { uow } = fakeUow(repo);
    const storage = fakeStorage();
    const photo = { assetsInUse: vi.fn(async (_o: string, ids: string[]) => ids) };
    const svc = new AssetsServiceImpl({
      ...onStorageHost(storage),
      repo,
      uow,
      content: () => ({ contentTypeOf: async () => null }),
      usage: () => [photo],
      uses: () => noUses,
      memberImageMaxBytes: 1000,
      memberFileMaxBytes: 4000,
    });
    const now = new Date();
    assets.push({
      orgId: 'org-1',
      id: 'asset_photo',
      key: 'org/org-1/image/asset_photo/me.png',
      kind: 'image',
      source: 'member',
      filename: 'me.png',
      contentType: 'image/png',
      size: 10,
      status: 'ready',
      uploadedBy: 'ou_1',
      contentId: null,
      ...onStorage,
      createdAt: now,
      updatedAt: now,
    });

    await expect(svc.remove('asset_photo', uploader('ou_1'))).rejects.toThrow(
      'This file is still in use',
    );
    expect(photo.assetsInUse).toHaveBeenCalledWith('org-1', ['asset_photo']);
    expect(await repo.findById('org-1', 'asset_photo')).not.toBeNull();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('lets the uploader remove their own unreferenced upload', async () => {
    const { svc, repo, storage } = service();
    const ticket = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );
    await expect(svc.remove(ticket.asset.id, uploader('ou_2'))).rejects.toThrow(ForbiddenError);
    await expect(svc.remove('ast_missing', uploader('ou_1'))).rejects.toThrow(ForbiddenError);
    await expect(svc.remove('ast_missing', admin())).rejects.toThrow(NotFoundError);
    await expect(svc.remove(ticket.asset.id, uploader('ou_1'))).resolves.toBeUndefined();
    expect(storage.remove).toHaveBeenCalledWith(ticket.asset.key);
    expect(await repo.findById('org-1', ticket.asset.id)).toBeNull();
  });

  it('sweeps member uploads older than the one-hour grace that nothing references', async () => {
    const { repo, assets, readers } = fakeRepo(new Set(['asset_kept']));
    const { uow, appended } = fakeUow(repo);
    const storage = fakeStorage();
    const svc = new AssetsServiceImpl({
      ...onStorageHost(storage),
      repo,
      uow,
      ...readers,
      memberImageMaxBytes: 1000,
      memberFileMaxBytes: 4000,
    });
    const now = new Date('2026-10-22T12:00:00Z');
    const old = new Date('2026-10-22T10:00:00Z');
    const base = {
      orgId: 'org-1',
      kind: 'image' as const,
      filename: 'me.png',
      contentType: 'image/png',
      size: 10,
      status: 'ready' as const,
      uploadedBy: 'ou_1',
      contentId: null,
      ...onStorage,
      createdAt: old,
      updatedAt: old,
    };
    assets.push(
      { ...base, id: 'asset_stale', key: 'k1', source: 'member' },
      { ...base, id: 'asset_kept', key: 'k2', source: 'member' },
      { ...base, id: 'asset_lib', key: 'k3', source: 'library' },
      {
        ...base,
        id: 'asset_recent',
        key: 'k4',
        source: 'member',
        createdAt: new Date('2026-10-22T11:30:00Z'),
      },
    );

    expect(await svc.removeUnattached('org-1', now)).toBe(1);
    expect(assets.map((a) => a.id)).toEqual(['asset_kept', 'asset_lib', 'asset_recent']);
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(appended.map((e) => e.type)).toEqual(['asset.deleted']);
    expect(await svc.removeUnattached('org-1', now)).toBe(0);
  });

  it('skips an upload that was attached after the sweep listed it', async () => {
    const { repo, assets, readers } = fakeRepo();
    const { uow } = fakeUow(repo);
    const storage = fakeStorage();
    const svc = new AssetsServiceImpl({
      ...onStorageHost(storage),
      repo,
      uow,
      ...readers,
      memberImageMaxBytes: 1000,
      memberFileMaxBytes: 4000,
    });
    const old = new Date('2026-10-01T00:00:00Z');
    assets.push({
      orgId: 'org-1',
      id: 'asset_raced',
      key: 'k1',
      kind: 'image',
      source: 'member',
      filename: 'me.png',
      contentType: 'image/png',
      size: 10,
      status: 'ready',
      uploadedBy: 'ou_1',
      contentId: null,
      ...onStorage,
      createdAt: old,
      updatedAt: old,
    });
    repo.delete = async () => {
      throw new ConflictError('This file is still in use');
    };

    expect(await svc.removeUnattached('org-1', new Date('2026-10-22T00:00:00Z'))).toBe(0);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('keeps sweeping past an upload that fails to delete and logs it', async () => {
    const { repo, assets, readers } = fakeRepo();
    const { uow } = fakeUow(repo);
    const { logger, entries } = createCapturingLogger();
    const svc = new AssetsServiceImpl({
      ...onStorageHost(fakeStorage()),
      repo,
      uow,
      ...readers,
      memberImageMaxBytes: 1000,
      memberFileMaxBytes: 4000,
      logger,
    });
    const old = new Date('2026-10-01T00:00:00Z');
    const base = {
      orgId: 'org-1',
      kind: 'image' as const,
      source: 'member' as const,
      filename: 'me.png',
      contentType: 'image/png',
      size: 10,
      status: 'ready' as const,
      uploadedBy: 'ou_1',
      contentId: null,
      ...onStorage,
      createdAt: old,
      updatedAt: old,
    };
    assets.push({ ...base, id: 'asset_broken', key: 'k1' }, { ...base, id: 'asset_ok', key: 'k2' });
    const del = repo.delete.bind(repo);
    repo.delete = async (orgId, id) => {
      if (id === 'asset_broken') {
        throw new Error('db down');
      }
      return del(orgId, id);
    };

    expect(await svc.removeUnattached('org-1', new Date('2026-10-22T00:00:00Z'))).toBe(1);
    expect(assets.map((a) => a.id)).toEqual(['asset_broken']);
    expect(entries).toContainEqual({
      level: 'error',
      msg: 'unattached upload not removed',
      meta: { orgId: 'org-1', assetId: 'asset_broken', err: new Error('db down') },
    });
    expect(entries).toContainEqual(
      expect.objectContaining({
        msg: 'unattached uploads removed',
        meta: { orgId: 'org-1', count: 1, stray: 0, publicCopies: 0, failed: 1 },
      }),
    );
  });

  it('deletes the registry row before the stored object', async () => {
    const { svc, repo, storage } = service();
    const order: string[] = [];
    const del = repo.delete.bind(repo);
    repo.delete = async (orgId, id) => {
      order.push('row');
      return del(orgId, id);
    };
    vi.mocked(storage.remove).mockImplementation(async () => {
      order.push('object');
    });
    const ticket = await svc.requestUpload(
      { filename: 'a.mp4', contentType: 'video/mp4', size: 42 },
      admin('ou_1'),
    );

    await expect(svc.remove(ticket.asset.id, admin())).resolves.toBeUndefined();
    expect(order).toEqual(['row', 'object']);
  });

  it('finalizes a member upload under a key the upload ticket does not cover', async () => {
    const { svc, storage } = service({
      storage: fakeStorage({ size: 10, contentType: 'image/png' }),
    });
    const ticket = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );

    const confirmed = await svc.confirm(ticket.asset.id, uploader('ou_1'));

    expect(confirmed?.status).toBe('ready');
    expect(ticket.asset.key).toBe(`org/org-1/uploads/${ticket.asset.id}/me.png`);
    expect(confirmed?.key).toBe(`org/org-1/image/${ticket.asset.id}/me.png`);
    expect(storage.copy).toHaveBeenCalledWith({ from: ticket.asset.key, to: confirmed?.key });
    expect(storage.stat).toHaveBeenCalledWith(confirmed?.key);
    expect(storage.remove).toHaveBeenCalledWith(ticket.asset.key);
  });

  it('leaves a ready asset and its bytes alone when it is confirmed again', async () => {
    const storage = fakeStorage({ size: 10, contentType: 'image/png' });
    const { svc, repo, appended } = service({ storage });
    const ticket = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );
    const confirmed = await svc.confirm(ticket.asset.id, uploader('ou_1'));
    vi.mocked(storage.stat).mockResolvedValue({ key: 'k', size: 5000, contentType: 'image/png' });
    vi.mocked(storage.remove).mockClear();

    const again = await svc.confirm(ticket.asset.id, uploader('ou_1'));

    expect(again).toEqual(confirmed);
    expect(storage.remove).not.toHaveBeenCalled();
    expect(await repo.findById('org-1', ticket.asset.id)).toEqual(confirmed);
    expect(appended.map((e) => e.type)).toEqual(['asset.created', 'asset.ready']);
  });

  it('re-derives the kind from the stored content type when an upload is confirmed', async () => {
    const { svc } = service({ storage: fakeStorage({ size: 42, contentType: 'video/mp4' }) });
    const ticket = await svc.requestUpload(
      { filename: 'clip', contentType: 'application/octet-stream' },
      admin('ou_1'),
    );
    expect(ticket.asset.kind).toBe('document');

    const confirmed = await svc.confirm(ticket.asset.id, admin());

    expect(confirmed).toMatchObject({ kind: 'video', contentType: 'video/mp4', size: 42 });
  });

  it('refuses staff the finalize of a member upload but lets them delete it', async () => {
    const { svc } = service({ storage: fakeStorage({ size: 10, contentType: 'image/png' }) });
    const library = await svc.requestUpload(
      { filename: 'a.png', contentType: 'image/png' },
      admin('ou_staff'),
    );
    const member = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );

    await expect(svc.confirm(member.asset.id, admin())).rejects.toThrow(
      'Only the uploader can finalize a member upload',
    );
    await svc.confirm(library.asset.id, admin());
    await svc.confirm(member.asset.id, uploader('ou_1'));
    await expect(svc.remove(member.asset.id, admin())).resolves.toBeUndefined();
  });

  it('answers which ids are library assets of the org and their status, in the order asked', async () => {
    const { svc } = service({ storage: fakeStorage({ size: 10, contentType: 'image/png' }) });
    const upload = (filename: string) =>
      svc.requestUpload({ filename, contentType: 'image/png' }, admin('ou_staff'));
    const first = await upload('a.png');
    const second = await upload('b.png');
    const pending = await upload('c.png');
    const member = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );
    await svc.confirm(first.asset.id, admin());
    await svc.confirm(second.asset.id, admin());
    await svc.confirm(member.asset.id, uploader('ou_1'));

    expect(
      await svc.libraryAssetsFor('org-1', [
        second.asset.id,
        pending.asset.id,
        member.asset.id,
        'ast_missing',
        first.asset.id,
      ]),
    ).toEqual([
      {
        id: second.asset.id,
        contentId: null,
        kind: 'image',
        status: 'ready',
        downloadable: true,
      },
      {
        id: pending.asset.id,
        contentId: null,
        kind: 'image',
        status: 'pending',
        downloadable: true,
      },
      { id: first.asset.id, contentId: null, kind: 'image', status: 'ready', downloadable: true },
    ]);
  });

  it('checks the copied object, which the upload ticket cannot replace', async () => {
    const storage = fakeStorage();
    vi.mocked(storage.stat).mockImplementation(async (key: string) =>
      key.includes('/uploads/')
        ? { key, size: 10, contentType: 'image/png' }
        : { key, size: 5000, contentType: 'image/png' },
    );
    const { svc, repo } = service({ storage });
    const ticket = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );

    await expect(svc.confirm(ticket.asset.id, uploader('ou_1'))).rejects.toThrow(
      'This image is over the 1000 B limit',
    );
    const copied = vi.mocked(storage.copy).mock.calls[0]?.[0].to;
    expect(vi.mocked(storage.stat).mock.calls.map(([key]) => key)).toEqual([
      ticket.asset.key,
      copied,
    ]);
    expect(
      vi
        .mocked(storage.remove)
        .mock.calls.map(([key]) => key)
        .sort(),
    ).toEqual([copied, ticket.asset.key].sort());
    expect(await repo.findById('org-1', ticket.asset.id)).toBeNull();
  });

  it('stores one content type when the request repeats it', async () => {
    const { svc } = service();
    const ticket = await svc.requestUpload(
      { filename: 'a.png', contentType: 'image/png, image/png' },
      admin('ou_1'),
    );
    expect(ticket.asset.contentType).toBe('image/png');
    await expect(
      svc.requestUpload({ filename: 'a.png', contentType: 'image/png, text/plain' }, admin('ou_1')),
    ).rejects.toThrow('Send one content type');
  });

  it('accepts a stored object whose type is the declared type repeated', async () => {
    const storage = fakeStorage(
      { size: 10, contentType: 'image/png, image/png' },
      IMAGE_BYTES['image/png'],
    );
    const { svc } = service({ storage });
    const ticket = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );
    const confirmed = await svc.confirm(ticket.asset.id, uploader('ou_1'));
    expect(confirmed?.contentType).toBe('image/png');
  });

  it('refuses a stored object whose type is not the declared one', async () => {
    const storage = fakeStorage({ size: 10, contentType: 'image/png,text/plain' });
    const { svc, repo } = service({ storage });
    const ticket = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );

    await expect(svc.confirm(ticket.asset.id, uploader('ou_1'))).rejects.toThrow(
      'The uploaded file is not the declared type',
    );
    expect(await repo.findById('org-1', ticket.asset.id)).toBeNull();
  });

  it('removes a library upload whose stored type is not a single type, and its pending asset', async () => {
    const storage = fakeStorage({ size: 10, contentType: 'image/png,text/plain' });
    const { svc, repo, appended } = service({ storage });
    const ticket = await svc.requestUpload(
      { filename: 'a.png', contentType: 'image/png' },
      admin('ou_1'),
    );

    await expect(svc.confirm(ticket.asset.id, admin())).rejects.toThrow(
      'The uploaded file is not the declared type',
    );
    expect(await repo.findById('org-1', ticket.asset.id)).toBeNull();
    expect(storage.remove).toHaveBeenCalledWith(ticket.asset.key);
    expect(appended.map((e) => e.type)).toEqual(['asset.created', 'asset.deleted']);
  });

  it('keeps a pending upload pending without copying when nothing was uploaded', async () => {
    const storage = fakeStorage({ size: 10, contentType: 'image/png' });
    const { svc } = service({ storage });
    const ticket = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );
    vi.mocked(storage.stat).mockResolvedValueOnce(null);

    expect(await svc.confirm(ticket.asset.id, uploader('ou_1'))).toMatchObject({
      status: 'pending',
    });
    expect(storage.copy).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('returns the current row and keeps the final object when another finalize won', async () => {
    const storage = fakeStorage({ size: 10, contentType: 'image/png' });
    const { svc, repo, assets } = service({ storage });
    const ticket = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );
    const finalKey = `org/org-1/image/${ticket.asset.id}/me.png`;
    repo.markReady = async () => {
      Object.assign(assets[0]!, { status: 'ready', key: finalKey, size: 10 });
      return null;
    };

    const result = await svc.confirm(ticket.asset.id, uploader('ou_1'));

    expect(result).toMatchObject({ status: 'ready', key: finalKey });
    expect(storage.copy).toHaveBeenCalledWith({ from: ticket.asset.key, to: finalKey });
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('propagates a storage failure during finalize', async () => {
    const storage = fakeStorage({ size: 10, contentType: 'image/png' });
    const { svc, repo } = service({ storage });
    const ticket = await svc.requestUpload(
      { source: 'member', filename: 'me.png', contentType: 'image/png' },
      uploader('ou_1'),
    );
    vi.mocked(storage.copy).mockRejectedValue(new Error('copy failed'));

    await expect(svc.confirm(ticket.asset.id, uploader('ou_1'))).rejects.toThrow('copy failed');
    expect(storage.remove).not.toHaveBeenCalled();
    expect(await repo.findById('org-1', ticket.asset.id)).toMatchObject({ status: 'pending' });
  });

  it('sweeps stray objects under the uploads prefix that no asset holds once the ticket has expired', async () => {
    const storage = fakeStorage();
    const { svc, assets, appended } = service({ storage });
    const now = new Date('2026-10-22T12:00:00Z');
    const expired = '2026-10-22T11:54:00Z';
    const live = '2026-10-22T11:58:00Z';
    const base = {
      orgId: 'org-1',
      kind: 'image' as const,
      source: 'member' as const,
      filename: 'me.png',
      contentType: 'image/png',
      size: 10,
      uploadedBy: 'ou_1',
      contentId: null,
      ...onStorage,
      createdAt: now,
      updatedAt: now,
    };
    assets.push(
      {
        ...base,
        id: 'ast_pending',
        key: 'org/org-1/uploads/ast_pending/me.png',
        status: 'pending',
      },
      { ...base, id: 'ast_ready', key: 'org/org-1/uploads/ast_ready/me.png', status: 'ready' },
    );
    vi.mocked(storage.list).mockImplementation(async (prefix) =>
      prefix.startsWith('public/') ? [] : uploadsListing,
    );
    const uploadsListing = [
      { key: 'org/org-1/uploads/ast_pending/me.png', size: 10, lastModified: expired },
      { key: 'org/org-1/uploads/ast_ready/me.png', size: 10, lastModified: expired },
      { key: 'org/org-1/uploads/ast_refused/me.png', size: 10, lastModified: expired },
      { key: 'org/org-1/uploads/ast_recent/me.png', size: 10, lastModified: live },
      { key: 'org/org-1/uploads/ast_undated/me.png', size: 10 },
    ];

    expect(await svc.removeUnattached('org-1', now)).toBe(1);

    expect(storage.list).toHaveBeenCalledWith('org/org-1/uploads/');
    expect(vi.mocked(storage.remove).mock.calls).toEqual([
      ['org/org-1/uploads/ast_refused/me.png'],
    ]);
    expect(assets.map((a) => a.id)).toEqual(['ast_pending', 'ast_ready']);
    expect(appended).toEqual([]);
  });

  it('is idle when no row and no stray upload is due', async () => {
    const storage = fakeStorage();
    const { svc } = service({ storage });
    vi.mocked(storage.list).mockImplementation(async (prefix) =>
      prefix.startsWith('public/')
        ? []
        : [
            {
              key: 'org/org-1/uploads/ast_recent/me.png',
              size: 10,
              lastModified: '2026-10-22T11:58:00Z',
            },
          ],
    );
    expect(await svc.removeUnattached('org-1', new Date('2026-10-22T12:00:00Z'))).toBe(0);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('refuses a member image cap that is not a positive integer', () => {
    for (const memberImageMaxBytes of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => service({ memberImageMaxBytes })).toThrow('invalid memberImageMaxBytes');
    }
    for (const memberFileMaxBytes of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => service({ memberFileMaxBytes })).toThrow('invalid memberFileMaxBytes');
    }
  });

  it('reports ready files of the org with their name, type and size', async () => {
    const { svc, assets } = service();
    const now = new Date();
    const base = {
      kind: 'document' as const,
      source: 'library' as const,
      contentType: 'application/pdf',
      uploadedBy: 'ou_1',
      contentId: null,
      ...onStorage,
      createdAt: now,
      updatedAt: now,
    };
    assets.push(
      {
        ...base,
        orgId: 'org-1',
        id: 'ast_ready',
        key: 'k1',
        filename: 'a.pdf',
        size: 10,
        status: 'ready',
      },
      {
        ...base,
        orgId: 'org-1',
        id: 'ast_pending',
        key: 'k2',
        filename: 'b.pdf',
        size: 0,
        status: 'pending',
      },
      {
        ...base,
        orgId: 'org-2',
        id: 'ast_other',
        key: 'k3',
        filename: 'c.pdf',
        size: 5,
        status: 'ready',
      },
    );

    expect(
      await svc.readyFiles('org-1', ['ast_ready', 'ast_pending', 'ast_other', 'ast_missing']),
    ).toEqual({
      ast_ready: { filename: 'a.pdf', contentType: 'application/pdf', size: 10 },
    });
    expect(await svc.readyFiles('org-1', [])).toEqual({});
  });
});

describe('public images', () => {
  const now = new Date('2026-11-08T12:00:00Z');
  const image: Asset = {
    orgId: 'org-1',
    id: 'ast_cover',
    kind: 'image',
    source: 'library',
    status: 'ready',
    key: 'org/org-1/image/ast_cover/cover.png',
    filename: 'cover.png',
    contentType: 'image/png',
    size: 10,
    uploadedBy: 'ou_1',
    contentId: null,
    ...onStorage,
    createdAt: now,
    updatedAt: now,
  };

  function withImage() {
    const storage = fakeStorage();
    const built = service({ storage });
    built.assets.push({ ...image });
    return { ...built, storage };
  }

  it('publishes the wanted image under its owner and removes any other copy there', async () => {
    const { svc, storage } = withImage();
    vi.mocked(storage.list).mockResolvedValue([{ key: 'public/org-1/crs_1/ast_old', size: 5 }]);
    await svc.syncPublicImages('org-1', 'crs_1', ['ast_cover']);
    expect(storage.list).toHaveBeenCalledWith('public/org-1/crs_1/');
    expect(storage.remove).toHaveBeenCalledWith('public/org-1/crs_1/ast_old');
    expect(storage.publish).toHaveBeenCalledWith({
      from: 'org/org-1/image/ast_cover/cover.png',
      to: 'public/org-1/crs_1/ast_cover',
    });
  });

  it('changes nothing when the wanted copy is already there', async () => {
    const { svc, storage } = withImage();
    vi.mocked(storage.list).mockResolvedValue([{ key: 'public/org-1/crs_1/ast_cover', size: 10 }]);
    await svc.syncPublicImages('org-1', 'crs_1', ['ast_cover']);
    expect(storage.remove).not.toHaveBeenCalled();
    expect(storage.publish).not.toHaveBeenCalled();
  });

  it('keeps several images under one owner and publishes the ones missing', async () => {
    const { svc, storage, assets } = withImage();
    assets.push({ ...image, id: 'ast_icon', key: 'org/org-1/image/ast_icon/icon.png' });
    vi.mocked(storage.list).mockResolvedValue([
      { key: 'public/org-1/spc_1/ast_cover', size: 10 },
      { key: 'public/org-1/spc_1/ast_old', size: 10 },
    ]);
    await svc.syncPublicImages('org-1', 'spc_1', ['ast_cover', 'ast_icon']);
    expect(vi.mocked(storage.remove).mock.calls).toEqual([['public/org-1/spc_1/ast_old']]);
    expect(vi.mocked(storage.publish).mock.calls).toEqual([
      [{ from: 'org/org-1/image/ast_icon/icon.png', to: 'public/org-1/spc_1/ast_icon' }],
    ]);
  });

  it('removes every copy when nothing should be public', async () => {
    const { svc, storage } = withImage();
    vi.mocked(storage.list).mockResolvedValue([{ key: 'public/org-1/crs_1/ast_cover', size: 10 }]);
    await svc.syncPublicImages('org-1', 'crs_1', []);
    expect(storage.remove).toHaveBeenCalledWith('public/org-1/crs_1/ast_cover');
    expect(storage.publish).not.toHaveBeenCalled();
  });

  it('publishes only a ready image of the org, and never throws on a storage failure', async () => {
    const { svc, storage, assets } = withImage();
    assets.push({ ...image, id: 'ast_pdf', kind: 'document', contentType: 'application/pdf' });
    await svc.syncPublicImages('org-1', 'crs_1', ['ast_pdf']);
    await svc.syncPublicImages('org-1', 'crs_1', ['ast_missing']);
    expect(storage.publish).not.toHaveBeenCalled();
    vi.mocked(storage.list).mockRejectedValue(new Error('storage down'));
    await expect(svc.syncPublicImages('org-1', 'crs_1', ['ast_cover'])).resolves.toBeUndefined();
  });

  it('removes the public copies of an asset when the asset is removed', async () => {
    const { svc, storage } = withImage();
    vi.mocked(storage.list).mockResolvedValue([
      { key: 'public/org-1/crs_1/ast_cover', size: 10 },
      { key: 'public/org-1/crs_2/ast_other', size: 10 },
    ]);
    await svc.remove('ast_cover', admin());
    expect(storage.remove).toHaveBeenCalledWith('public/org-1/crs_1/ast_cover');
    expect(storage.remove).not.toHaveBeenCalledWith('public/org-1/crs_2/ast_other');
  });

  it('sweeps public copies whose asset is gone', async () => {
    const { svc, storage } = withImage();
    vi.mocked(storage.list).mockImplementation(async (prefix) =>
      prefix === 'public/org-1/'
        ? [
            { key: 'public/org-1/crs_1/ast_cover', size: 10 },
            { key: 'public/org-1/pst_9/ast_gone', size: 10 },
          ]
        : [],
    );
    expect(await svc.removeUnattached('org-1', now)).toBe(1);
    expect(vi.mocked(storage.remove).mock.calls).toEqual([['public/org-1/pst_9/ast_gone']]);
  });

  it('builds a public image URL from the public key', () => {
    const urls = createFileUrls((key) => `https://cdn.test/${key}`);
    expect(urls.publicImage('org-1', 'ou_1', 'ast_me')).toBe(
      'https://cdn.test/public/org-1/ou_1/ast_me',
    );
  });
});

describe('AssetsService permissions', () => {
  const james = actorWith({ id: 'ou_james', content: { crs_1: ['courses:write'] } });

  it('lets James upload and confirm for crs_1 and records the item on the asset', async () => {
    const { svc } = service();
    const ticket = await svc.requestUpload(
      { filename: 'a.mp4', contentType: 'video/mp4', size: 42, contentId: 'crs_1' },
      james,
    );
    expect(ticket.asset.contentId).toBe('crs_1');
    expect(ticket.asset.uploadedBy).toBe('ou_james');
    const confirmed = await svc.confirm(ticket.asset.id, james);
    expect(confirmed?.status).toBe('ready');
  });

  it('refuses James an upload for crs_2, for a download, or to the library', async () => {
    const { svc } = service();
    await expect(
      svc.requestUpload({ filename: 'a.mp4', contentType: 'video/mp4', contentId: 'crs_2' }, james),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      svc.requestUpload({ filename: 'a.mp4', contentType: 'video/mp4', contentId: 'dl_1' }, james),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      svc.requestUpload({ filename: 'a.mp4', contentType: 'video/mp4' }, james),
    ).rejects.toThrow(ForbiddenError);
  });

  it('answers 404 for an unknown item, to media:write holders too, and stores nothing', async () => {
    const { svc, assets } = service();
    for (const actor of [admin(), james]) {
      await expect(
        svc.requestUpload(
          { filename: 'a.mp4', contentType: 'video/mp4', contentId: 'crs_typo' },
          actor,
        ),
      ).rejects.toThrow(NotFoundError);
    }
    expect(assets).toEqual([]);
  });

  it('refuses James the confirm of a library file or of a file uploaded for another course', async () => {
    const { svc } = service();
    const library = await svc.requestUpload(
      { filename: 'a.png', contentType: 'image/png' },
      admin(),
    );
    const other = await svc.requestUpload(
      { filename: 'b.png', contentType: 'image/png', contentId: 'crs_2' },
      admin(),
    );
    await expect(svc.confirm(library.asset.id, james)).rejects.toThrow(ForbiddenError);
    await expect(svc.confirm(other.asset.id, james)).rejects.toThrow(ForbiddenError);
  });

  it('needs media:delete to delete from the library', async () => {
    const { svc } = service();
    const ticket = await svc.requestUpload(
      { filename: 'a.png', contentType: 'image/png', contentId: 'crs_1' },
      james,
    );
    await expect(svc.remove(ticket.asset.id, james)).rejects.toThrow(ForbiddenError);
    await expect(svc.remove(ticket.asset.id, admin())).resolves.toBeUndefined();
  });

  it('refuses every permission-declared method to an actor who holds nothing', async () => {
    const { svc } = service();
    const ticket = await svc.requestUpload(
      { filename: 'a.png', contentType: 'image/png' },
      admin(),
    );
    const nobody = uploader('ou_nobody');
    await expect(
      svc.requestUpload({ filename: 'a.png', contentType: 'image/png' }, nobody),
    ).rejects.toThrow(ForbiddenError);
    await expect(svc.confirm(ticket.asset.id, nobody)).rejects.toThrow(ForbiddenError);
    await expect(svc.remove(ticket.asset.id, nobody)).rejects.toThrow(ForbiddenError);
  });
});

describe('the sweep asks the contexts that use files', () => {
  it('asks each context once for every old member upload and keeps what any of them uses', async () => {
    const { repo, assets } = fakeRepo();
    const { uow } = fakeUow(repo);
    const byContent = { assetsInUse: vi.fn(async () => ['asset_thumb']) };
    const byDiscussion = { assetsInUse: vi.fn(async () => ['asset_cover']) };
    const byIdentity = { assetsInUse: vi.fn(async (): Promise<string[]> => []) };
    const svc = new AssetsServiceImpl({
      ...onStorageHost(fakeStorage()),
      repo,
      uow,
      content: () => ({ contentTypeOf: async () => null }),
      usage: () => [byContent, byDiscussion, byIdentity],
      uses: () => noUses,
      memberImageMaxBytes: 1000,
      memberFileMaxBytes: 4000,
    });
    const old = new Date('2026-10-22T10:00:00Z');
    const base = {
      orgId: 'org-1',
      kind: 'image' as const,
      filename: 'me.png',
      contentType: 'image/png',
      size: 10,
      status: 'ready' as const,
      source: 'member' as const,
      uploadedBy: 'ou_1',
      contentId: null,
      ...onStorage,
      createdAt: old,
      updatedAt: old,
    };
    assets.push(
      { ...base, id: 'asset_thumb', key: 'k1' },
      { ...base, id: 'asset_cover', key: 'k2' },
      { ...base, id: 'asset_stale', key: 'k3' },
    );

    expect(await svc.removeUnattached('org-1', new Date('2026-10-22T12:00:00Z'))).toBe(1);
    expect(assets.map((a) => a.id)).toEqual(['asset_thumb', 'asset_cover']);
    for (const reader of [byContent, byDiscussion, byIdentity]) {
      expect(reader.assetsInUse).toHaveBeenCalledTimes(1);
      expect(reader.assetsInUse).toHaveBeenCalledWith('org-1', [
        'asset_thumb',
        'asset_cover',
        'asset_stale',
      ]);
    }
  });

  it('asks no context when there is no old member upload', async () => {
    const { repo } = fakeRepo();
    const usage = { assetsInUse: vi.fn(async (): Promise<string[]> => []) };
    const svc = new AssetsServiceImpl({
      ...onStorageHost(fakeStorage()),
      repo,
      uow: fakeUow(repo).uow,
      content: () => ({ contentTypeOf: async () => null }),
      usage: () => [usage],
      uses: () => noUses,
      memberImageMaxBytes: 1000,
      memberFileMaxBytes: 4000,
    });
    expect(await svc.removeUnattached('org-1', new Date())).toBe(0);
    expect(usage.assetsInUse).not.toHaveBeenCalled();
  });
});

describe('the refusal names where a file is used', () => {
  const lesson: AssetUse = {
    kind: 'file',
    item: { type: 'activity', id: 'act_1', title: 'Week 1', parentId: 'crs_1' },
  };
  const thumbnail: AssetUse = {
    kind: 'thumbnail',
    item: { type: 'course', id: 'crs_1', title: 'Intro to Sales', parentId: null },
  };

  function withUses(opts: { inUse: boolean; uses: AssetUse[][] }) {
    const { repo, assets } = fakeRepo();
    const { uow } = fakeUow(repo);
    const storage = fakeStorage();
    const reads = [...opts.uses];
    const svc = new AssetsServiceImpl({
      ...onStorageHost(storage),
      repo,
      uow,
      content: () => ({ contentTypeOf: async () => null }),
      usage: () => [
        {
          assetsInUse: vi.fn(async (_o: string, ids: string[]) => (opts.inUse ? ids : [])),
        },
      ],
      uses: () => ({ assetUses: vi.fn(async () => reads.shift() ?? []) }),
      memberImageMaxBytes: 1000,
      memberFileMaxBytes: 4000,
    });
    const now = new Date();
    assets.push({
      orgId: 'org-1',
      id: 'asset_lib',
      key: 'k1',
      kind: 'image',
      source: 'library',
      filename: 'a.png',
      contentType: 'image/png',
      size: 10,
      status: 'ready',
      uploadedBy: 'ou_1',
      contentId: null,
      ...onStorage,
      createdAt: now,
      updatedAt: now,
    });
    return { svc, storage };
  }

  it('lists what content reports', async () => {
    const { svc } = withUses({ inUse: false, uses: [[thumbnail, lesson]] });
    expect(await svc.assetUses('org-1', 'asset_lib')).toEqual([thumbnail, lesson]);
  });

  it('names where the file is used, and leaves storage alone', async () => {
    const { svc, storage } = withUses({ inUse: true, uses: [[thumbnail, lesson]] });
    await expect(svc.remove('asset_lib', admin())).rejects.toThrow(
      'This file is used as the thumbnail of the course "Intro to Sales" and as a file in the lesson "Week 1", so it can\'t be deleted.',
    );
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('keeps the plain refusal when a context other than content uses the file', async () => {
    const { svc, storage } = withUses({ inUse: true, uses: [[]] });
    await expect(svc.remove('asset_lib', admin())).rejects.toThrow('This file is still in use');
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('deletes a file nothing uses', async () => {
    const { svc, storage } = withUses({ inUse: false, uses: [] });
    await svc.remove('asset_lib', admin());
    expect(storage.remove).toHaveBeenCalled();
  });
});

describe('library videos and their hosts', () => {
  const NOW = new Date('2026-12-23T12:00:00Z');
  const LESSON = { filename: 'lesson-1.mp4', contentType: 'video/mp4', size: 1503238553 };
  const owner = admin('ou_1', 'org_1');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function cloudflareHost() {
    return {
      id: 'cloudflare',
      createUpload: vi.fn<VideoHost['createUpload']>(async () => ({
        key: 'uid_1',
        upload: {
          protocol: 'tus',
          url: 'https://upload.test/uid_1',
          create: false,
          headers: {},
          metadata: {},
          chunkSize: 52428800,
          expiresInSeconds: 21600,
        },
      })),
      uploaded: vi.fn<VideoHost['uploaded']>(async () => ({ state: 'awaiting-upload' })),
      status: vi.fn<VideoHost['status']>(async () => ({ state: 'processing' })),
      playback: vi.fn<VideoHost['playback']>(async () => ({
        url: 'https://play.test/uid_1.m3u8',
        delivery: 'hls',
      })),
      remove: vi.fn<VideoHost['remove']>(async () => {}),
    };
  }

  function wired() {
    const { logger, entries } = createCapturingLogger();
    const storage = fakeStorage();
    const files = storageHost(storage);
    const cloudflare = cloudflareHost();
    const built = service({
      storage,
      hosts: [files, cloudflare],
      activeHost: 'cloudflare',
      logger,
    });
    return { ...built, storage, files, cloudflare, entries };
  }

  function video(over: Partial<Asset> = {}): Asset {
    return {
      orgId: 'org_1',
      id: 'asset_1',
      key: 'uid_1',
      kind: 'video',
      source: 'library',
      filename: 'lesson-1.mp4',
      contentType: 'video/mp4',
      size: 1503238553,
      status: 'ready',
      uploadedBy: 'ou_1',
      contentId: null,
      ...onStorage,
      host: 'cloudflare',
      createdAt: NOW,
      updatedAt: NOW,
      ...over,
    };
  }

  it('a library video for a course goes to the active host', async () => {
    const { svc, assets, cloudflare, storage } = wired();

    const { asset, ...ticket } = await svc.requestUpload({ ...LESSON, contentId: 'crs_1' }, owner);

    expect(cloudflare.createUpload.mock.calls).toEqual([
      [
        {
          orgId: 'org_1',
          assetId: asset.id,
          filename: 'lesson-1.mp4',
          contentType: 'video/mp4',
          size: 1503238553,
          storageKey: `org/org_1/video/${asset.id}/lesson-1.mp4`,
        },
      ],
    ]);
    expect(assets).toEqual([asset]);
    expect(asset).toMatchObject({
      host: 'cloudflare',
      key: 'uid_1',
      status: 'pending',
      kind: 'video',
      contentType: 'video/mp4',
      size: 1503238553,
      contentId: 'crs_1',
      uploadExpiresAt: new Date('2026-12-23T18:00:00Z'),
    });
    expect(ticket).toEqual({
      protocol: 'tus',
      uploadUrl: 'https://upload.test/uid_1',
      create: false,
      headers: {},
      metadata: {},
      chunkSize: 52428800,
      expiresInSeconds: 21600,
    });
    expect(storage.presignUpload).not.toHaveBeenCalled();
  });

  it('a library video for a community or for no item goes to the active host', async () => {
    const { svc } = wired();

    const forCommunity = await svc.requestUpload({ ...LESSON, contentId: 'cmy_1' }, owner);
    const forNoItem = await svc.requestUpload(LESSON, owner);

    expect([forCommunity.asset.host, forNoItem.asset.host]).toEqual(['cloudflare', 'cloudflare']);
  });

  it('a library video registered with asFile goes to the storage host', async () => {
    const { svc, cloudflare } = wired();

    const { asset, ...ticket } = await svc.requestUpload(
      { ...LESSON, asFile: true, contentId: 'crs_1' },
      owner,
    );

    const key = `org/org_1/video/${asset.id}/lesson-1.mp4`;
    expect(asset).toMatchObject({
      host: 'storage',
      key,
      size: 1503238553,
      uploadExpiresAt: new Date('2026-12-23T12:05:00Z'),
    });
    expect(ticket).toEqual({
      protocol: 'put',
      method: 'PUT',
      uploadUrl: `https://storage/${key}`,
      headers: {},
      expiresInSeconds: 300,
    });
    expect(cloudflare.createUpload).not.toHaveBeenCalled();
  });

  it('a library video uploaded for a download or an event goes to the storage host', async () => {
    const { svc, cloudflare } = wired();

    const forDownload = await svc.requestUpload({ ...LESSON, contentId: 'dl_1' }, owner);
    const forEvent = await svc.requestUpload({ ...LESSON, contentId: 'evn_1' }, owner);

    expect([forDownload.asset.host, forEvent.asset.host]).toEqual(['storage', 'storage']);
    expect(cloudflare.createUpload).not.toHaveBeenCalled();
  });

  it('a content type is a video after trimming and lowercasing', async () => {
    const { svc } = wired();

    const { asset } = await svc.requestUpload({ ...LESSON, contentType: ' Video/MP4 ' }, owner);

    expect(asset).toMatchObject({ host: 'cloudflare', kind: 'video', contentType: 'video/mp4' });
  });

  it('a library video without a size is refused', async () => {
    const { svc, assets, cloudflare, files, appended } = wired();

    for (const size of [undefined, 0]) {
      for (const asFile of [false, true]) {
        await expect(svc.requestUpload({ ...LESSON, size, asFile }, owner)).rejects.toThrow(
          InvalidInputError,
        );
      }
    }

    expect(cloudflare.createUpload).not.toHaveBeenCalled();
    expect(files.createUpload).not.toHaveBeenCalled();
    expect(assets).toEqual([]);
    expect(appended).toEqual([]);
  });

  it('size and asFile are ignored for every other upload', async () => {
    const { svc, storage, files, cloudflare } = wired();

    const { asset, ...ticket } = await svc.requestUpload(
      { filename: 'logo.png', contentType: 'image/png', size: 5, asFile: true },
      owner,
    );

    const key = `org/org_1/image/${asset.id}/logo.png`;
    expect(asset).toMatchObject({ host: 'storage', key, size: 0, uploadExpiresAt: null });
    expect(ticket).toEqual({
      protocol: 'put',
      method: 'PUT',
      uploadUrl: `https://storage/${key}`,
      headers: {},
      expiresInSeconds: 300,
    });
    expect(storage.presignUpload).toHaveBeenCalledWith({ key, contentType: 'image/png' });
    expect(files.createUpload).not.toHaveBeenCalled();
    expect(cloudflare.createUpload).not.toHaveBeenCalled();
  });

  it('a member video goes to object storage', async () => {
    const { svc, files, cloudflare } = wired();

    const { asset, protocol } = await svc.requestUpload({ ...LESSON, source: 'member' }, owner);

    expect(asset).toMatchObject({
      host: 'storage',
      key: `org/org_1/uploads/${asset.id}/lesson-1.mp4`,
      size: 0,
      uploadExpiresAt: null,
    });
    expect(protocol).toBe('put');
    expect(files.createUpload).not.toHaveBeenCalled();
    expect(cloudflare.createUpload).not.toHaveBeenCalled();
  });

  it("a refused upload answers the host's reason", async () => {
    const { svc, assets, appended, cloudflare } = wired();
    const reason = 'A file over 5 GiB cannot be uploaded in one request';
    cloudflare.createUpload.mockRejectedValue(new VideoUploadRefusedError(reason));

    await expect(svc.requestUpload(LESSON, owner)).rejects.toThrow(new InvalidInputError(reason));
    await expect(svc.requestUpload(LESSON, owner)).rejects.toBeInstanceOf(InvalidInputError);

    expect(assets).toEqual([]);
    expect(appended).toEqual([]);
  });

  it('a host that fails is logged and answers that it is unavailable', async () => {
    const { svc, assets, appended, cloudflare, entries } = wired();
    cloudflare.createUpload.mockRejectedValue(
      Object.assign(new Error('read failed'), { code: 'ECONNRESET' }),
    );

    await expect(svc.requestUpload(LESSON, owner)).rejects.toBeInstanceOf(UnavailableError);

    expect(assets).toEqual([]);
    expect(appended).toEqual([]);
    expect(entries.filter((e) => e.level === 'error')).toEqual([
      expect.objectContaining({
        meta: expect.objectContaining({
          orgId: 'org_1',
          host: 'cloudflare',
          error: 'ECONNRESET: read failed',
        }),
      }),
    ]);
  });

  it('registering emits asset.created with the host', async () => {
    const { svc, appended } = wired();

    const { asset } = await svc.requestUpload(LESSON, owner);

    expect(appended.map((e) => e.type)).toEqual(['asset.created']);
    expect(appended[0]?.data).toMatchObject({ id: asset.id, host: 'cloudflare' });
  });

  it('deleting a video removes it at its host in every status', async () => {
    for (const status of ['pending', 'processing', 'ready', 'failed'] as const) {
      const { svc, assets, appended, cloudflare, storage } = wired();
      assets.push(video({ status }));
      cloudflare.remove.mockImplementation(async () => {
        expect(assets).toEqual([]);
        expect(appended.map((e) => e.type)).toEqual(['asset.deleted']);
      });

      await svc.remove('asset_1', owner);

      expect(assets, status).toEqual([]);
      expect(cloudflare.remove.mock.calls, status).toEqual([['uid_1']]);
      expect(storage.remove, status).not.toHaveBeenCalled();
    }
  });

  it('a failing remove is logged and the delete succeeds', async () => {
    const { svc, assets, cloudflare, entries } = wired();
    assets.push(video());
    cloudflare.remove.mockRejectedValue(new Error('provider down'));

    await expect(svc.remove('asset_1', owner)).resolves.toBeUndefined();

    expect(assets).toEqual([]);
    expect(entries.filter((e) => e.level === 'error')).toEqual([
      expect.objectContaining({
        meta: expect.objectContaining({
          assetId: 'asset_1',
          host: 'cloudflare',
          key: 'uid_1',
          error: 'provider down',
        }),
      }),
    ]);
  });

  it('an asset on a host that is not wired is deleted with a warning', async () => {
    const { svc, assets, appended, storage, entries } = wired();
    assets.push(video({ host: 'mux', key: 'upl_1' }));

    await svc.remove('asset_1', owner);

    expect(assets).toEqual([]);
    expect(appended.map((e) => e.type)).toEqual(['asset.deleted']);
    expect(storage.remove).not.toHaveBeenCalled();
    expect(entries.filter((e) => e.level === 'warn')).toEqual([
      expect.objectContaining({ meta: expect.objectContaining({ host: 'mux', key: 'upl_1' }) }),
    ]);
  });

  it('libraryAssetsFor says whether a video can be saved as a file', async () => {
    const { svc, assets } = wired();
    assets.push(
      video({ id: 'asset_hosted' }),
      video({ id: 'asset_unwired', host: 'mux' }),
      video({ id: 'asset_file', host: 'storage' }),
      video({ id: 'asset_image', host: 'storage', kind: 'image', contentType: 'image/png' }),
    );

    const found = await svc.libraryAssetsFor('org_1', [
      'asset_hosted',
      'asset_unwired',
      'asset_file',
      'asset_image',
    ]);

    expect(found.map(({ id, downloadable }) => [id, downloadable])).toEqual([
      ['asset_hosted', false],
      ['asset_unwired', false],
      ['asset_file', true],
      ['asset_image', true],
    ]);
  });

  it('auditVideoHosts logs assets on hosts that are not wired and runs every check', async () => {
    const { logger, entries } = createCapturingLogger();
    const files = { ...storageHost(fakeStorage()), check: vi.fn(async () => {}) };
    const cloudflare = { ...cloudflareHost(), check: vi.fn(async () => {}) };
    const { svc, repo } = service({ hosts: [files, cloudflare], activeHost: 'cloudflare', logger });
    repo.hostCounts = async () => [
      { host: 'mux', count: 3 },
      { host: 'storage', count: 10 },
    ];

    await svc.auditVideoHosts();

    expect(entries.filter((e) => e.level === 'error').map((e) => e.meta)).toEqual([
      { host: 'mux', count: 3 },
    ]);
    expect(files.check).toHaveBeenCalledTimes(1);
    expect(cloudflare.check).toHaveBeenCalledTimes(1);

    files.check.mockRejectedValue(new Error('The bucket does not answer'));
    await expect(svc.auditVideoHosts()).rejects.toThrow('The bucket does not answer');
    expect(cloudflare.check).toHaveBeenCalledTimes(2);
  });

  it('auditVideoHosts names the host whose check failed and keeps its error', async () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    const files = { ...storageHost(fakeStorage()), check: vi.fn(async () => {}) };
    const cloudflare = {
      ...cloudflareHost(),
      check: vi.fn(async () => {
        throw refused;
      }),
    };
    const { svc } = service({ hosts: [files, cloudflare], activeHost: 'storage' });

    const error = await svc.auditVideoHosts().catch((err: unknown) => err);

    expect(error).toMatchObject({
      message: 'the video host "cloudflare" failed its check: connect ECONNREFUSED',
      cause: refused,
    });
  });

  it('auditVideoHosts logs what a host could not check and starts', async () => {
    const { logger, entries } = createCapturingLogger();
    const cloudflare = {
      ...cloudflareHost(),
      check: vi.fn(async () => ({ unchecked: ['Cloudflare Stream did not answer'] })),
    };
    const { svc } = service({ hosts: [cloudflare], activeHost: 'cloudflare', logger });

    await expect(svc.auditVideoHosts()).resolves.toBeUndefined();

    expect(entries.filter((e) => e.level === 'warn')).toEqual([
      {
        level: 'warn',
        msg: 'video host not fully checked',
        meta: { host: 'cloudflare', reason: 'Cloudflare Stream did not answer' },
      },
    ]);
  });

  it('two hosts with one id fail construction', () => {
    expect(() =>
      service({ hosts: [cloudflareHost(), cloudflareHost()], activeHost: 'cloudflare' }),
    ).toThrow('two video hosts share the id "cloudflare"');
  });

  it('an active host that is not wired fails construction', () => {
    expect(() => service({ activeHost: 'mux' })).toThrow(
      'the active video host "mux" is not wired',
    );
  });

  it('a video whose row is not saved is removed at its host', async () => {
    const { svc, repo, appended, cloudflare, entries } = wired();
    const refused = new Error('connection terminated');
    repo.insert = async () => {
      throw refused;
    };

    await expect(svc.requestUpload(LESSON, owner)).rejects.toBe(refused);

    expect(cloudflare.remove.mock.calls).toEqual([['uid_1']]);
    expect(appended).toEqual([]);
    expect(entries.filter((e) => e.level === 'error')).toEqual([]);
  });

  it('a removal that fails after the row was not saved is logged and the first error is kept', async () => {
    const { svc, repo, cloudflare, entries } = wired();
    const refused = new Error('connection terminated');
    repo.insert = async () => {
      throw refused;
    };
    cloudflare.remove.mockRejectedValue(new Error('provider down'));

    await expect(svc.requestUpload(LESSON, owner)).rejects.toBe(refused);

    expect(entries.filter((e) => e.level === 'error').map((e) => e.meta)).toEqual([
      expect.objectContaining({ host: 'cloudflare', key: 'uid_1', error: 'provider down' }),
    ]);
  });

  it('a file whose row is not saved asks no video host', async () => {
    const { svc, repo, files, cloudflare } = wired();
    repo.insert = async () => {
      throw new Error('connection terminated');
    };

    await expect(
      svc.requestUpload({ filename: 'logo.png', contentType: 'image/png' }, owner),
    ).rejects.toThrow('connection terminated');

    expect(files.remove).not.toHaveBeenCalled();
    expect(cloudflare.remove).not.toHaveBeenCalled();
  });

  it('deleting a video removes the key the row held when it was deleted', async () => {
    const { svc, repo, assets, appended, cloudflare } = wired();
    assets.push(video({ status: 'processing', key: 'upload:up_1' }));
    const del = repo.delete.bind(repo);
    repo.delete = async (orgId, id) => {
      await repo.replaceKey(orgId, id, 'asset:a1:p1');
      return del(orgId, id);
    };

    await svc.remove('asset_1', owner);

    expect(cloudflare.remove.mock.calls).toEqual([['asset:a1:p1']]);
    expect(appended.map((e) => [e.type, (e.data as Asset).key])).toEqual([
      ['asset.deleted', 'asset:a1:p1'],
    ]);
  });

  describe('removing the videos of an organization', () => {
    const at = vi.fn<Scheduler['at']>();
    const keys = (from: number, count: number): LibraryVideo[] =>
      Array.from({ length: count }, (_, i) => ({ host: 'cloudflare', key: `uid_${from + i}` }));

    beforeEach(() => {
      at.mockReset();
      at.mockResolvedValue(undefined);
    });

    function removing() {
      const { logger, entries } = createCapturingLogger();
      const storage = fakeStorage();
      const files = storageHost(storage);
      const cloudflare = cloudflareHost();
      const built = service({
        storage,
        hosts: [files, cloudflare],
        activeHost: 'cloudflare',
        scheduler: { at },
        logger,
      });
      const [job] = assetsJobs({ assets: built.svc, orgs: { orgIds: async () => [] } }).filter(
        ({ job }) => job === VIDEOS_REMOVE_JOB,
      );
      const run = (payload: unknown) =>
        job!.run(payload as never, { id: 'f', startedAt: new Date() });
      return { ...built, files, cloudflare, entries, run };
    }

    it('a delete whose removal at the host fails schedules the removal job for that video', async () => {
      const { svc, assets, cloudflare, entries, run } = removing();
      assets.push(video());
      cloudflare.remove.mockRejectedValueOnce(new Error('provider down'));

      await svc.remove('asset_1', owner);

      expect(assets).toEqual([]);
      expect(at.mock.calls).toEqual([
        [
          VIDEOS_REMOVE_JOB,
          expect.any(Date),
          'org_1:cloudflare:uid_1',
          { orgId: 'org_1', videos: [{ host: 'cloudflare', key: 'uid_1' }] },
        ],
      ]);
      expect(entries.filter((e) => e.level === 'warn').map((e) => e.meta)).toEqual([
        { orgId: 'org_1', assetId: 'asset_1', host: 'cloudflare', key: 'uid_1' },
      ]);

      await run(at.mock.calls[0]![3]);

      expect(cloudflare.remove.mock.calls).toEqual([['uid_1'], ['uid_1']]);
    });

    it('a removal job whose host still fails throws, so the scheduler retries it', async () => {
      const { cloudflare, run } = removing();
      cloudflare.remove.mockRejectedValue(new Error('provider down'));

      await expect(
        run({ orgId: 'org_1', videos: [{ host: 'cloudflare', key: 'uid_1' }] }),
      ).rejects.toThrow('1 videos could not be removed at their hosts');
    });

    it('a delete whose retry cannot be scheduled logs the video left at its host', async () => {
      const { svc, assets, cloudflare, entries } = removing();
      assets.push(video());
      cloudflare.remove.mockRejectedValue(new Error('provider down'));
      at.mockRejectedValue(new Error('scheduler down'));

      await expect(svc.remove('asset_1', owner)).resolves.toBeUndefined();

      expect(entries.filter((e) => e.level === 'error').map((e) => e.meta)).toEqual([
        expect.objectContaining({ host: 'cloudflare', key: 'uid_1', error: 'provider down' }),
        {
          orgId: 'org_1',
          assetId: 'asset_1',
          host: 'cloudflare',
          key: 'uid_1',
          error: 'scheduler down',
        },
      ]);
    });

    it('a delete whose removal at the host succeeds schedules nothing', async () => {
      const { svc, assets } = removing();
      assets.push(video());

      await svc.remove('asset_1', owner);

      expect(at).not.toHaveBeenCalled();
    });

    it('names the host and key of every library video of the org, whatever its status', async () => {
      const { svc, assets } = removing();
      const stored = 'org/org_1/video/asset_5/lesson-1.mp4';
      assets.push(
        video({ id: 'asset_1', key: 'uid_1', status: 'pending' }),
        video({ id: 'asset_2', key: 'uid_2', status: 'processing' }),
        video({ id: 'asset_3', key: 'uid_3', status: 'failed' }),
        video({ id: 'asset_4', key: 'upl_1', host: 'mux' }),
        video({ id: 'asset_5', key: stored, host: 'storage' }),
        video({ id: 'asset_6', key: 'member', host: 'storage', source: 'member' }),
        video({ id: 'asset_7', key: 'image', host: 'storage', kind: 'image' }),
        video({ id: 'asset_8', key: 'uid_8', orgId: 'org_2' }),
      );

      expect(await svc.libraryVideos('org_1')).toEqual([
        { host: 'cloudflare', key: 'uid_1' },
        { host: 'cloudflare', key: 'uid_2' },
        { host: 'cloudflare', key: 'uid_3' },
        { host: 'mux', key: 'upl_1' },
        { host: 'storage', key: stored },
      ]);
    });

    it('schedules at most 200 videos a run, each run under a key of its own', async () => {
      const { svc, cloudflare } = removing();
      const videos = keys(0, 401);

      await svc.scheduleVideoRemoval('org_1', videos);

      expect(at.mock.calls.map(([job, , key, payload]) => [job, key, payload])).toEqual([
        ['assets.videos.remove', 'org_1:0', { orgId: 'org_1', videos: videos.slice(0, 200) }],
        ['assets.videos.remove', 'org_1:1', { orgId: 'org_1', videos: videos.slice(200, 400) }],
        ['assets.videos.remove', 'org_1:2', { orgId: 'org_1', videos: videos.slice(400) }],
      ]);
      for (const [, runAt] of at.mock.calls) {
        expect(runAt.getTime()).toBeGreaterThan(NOW.getTime());
        expect(runAt.getTime()).toBeLessThanOrEqual(NOW.getTime() + 60_000);
      }
      expect(cloudflare.remove).not.toHaveBeenCalled();
    });

    it('logs the host and key of every video of a run before it schedules the run', async () => {
      const { svc, entries } = removing();
      const videos = [...keys(0, 200), { host: 'mux', key: 'upl_1' }];
      const loggedAtSchedule: number[] = [];
      at.mockImplementation(async () => {
        loggedAtSchedule.push(entries.length);
      });

      await svc.scheduleVideoRemoval('org_1', videos);

      expect(entries.map(({ level, meta }) => [level, meta])).toEqual([
        ['info', { orgId: 'org_1', videos: videos.slice(0, 200) }],
        ['info', { orgId: 'org_1', videos: [{ host: 'mux', key: 'upl_1' }] }],
      ]);
      expect(loggedAtSchedule).toEqual([1, 2]);
    });

    it('schedules nothing for an org without videos', async () => {
      const { svc, entries } = removing();

      await svc.scheduleVideoRemoval('org_1', []);

      expect(at).not.toHaveBeenCalled();
      expect(entries).toEqual([]);
    });

    it('logs once every host and key whose removal could not be scheduled, and does not throw', async () => {
      const { svc, entries } = removing();
      const videos = keys(0, 600);
      at.mockRejectedValueOnce(new Error('hatchet down'))
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('hatchet down'));

      await expect(svc.scheduleVideoRemoval('org_1', videos)).resolves.toBeUndefined();

      expect(at).toHaveBeenCalledTimes(3);
      expect(entries.filter((e) => e.level === 'error')).toEqual([
        expect.objectContaining({
          level: 'error',
          meta: {
            orgId: 'org_1',
            videos: [...videos.slice(0, 200), ...videos.slice(400)],
            error: 'hatchet down',
          },
        }),
      ]);
    });

    it('the job removes each video at its own host', async () => {
      const { run, files, cloudflare, entries } = removing();
      const videos = [
        { host: 'cloudflare', key: 'uid_1' },
        { host: 'storage', key: 'org/org_1/video/asset_5/lesson-1.mp4' },
        { host: 'cloudflare', key: 'uid_2' },
      ];

      await run({ orgId: 'org_1', videos });

      expect(cloudflare.remove.mock.calls).toEqual([['uid_1'], ['uid_2']]);
      expect(files.remove.mock.calls).toEqual([['org/org_1/video/asset_5/lesson-1.mp4']]);
      expect(entries.map(({ level, meta }) => [level, meta])).toEqual([
        ['info', { orgId: 'org_1', videos, removed: 3, failed: 0 }],
      ]);
    });

    it('the line that ends a run names the same videos as the line that starts it', async () => {
      const { svc, run, cloudflare, entries } = removing();
      cloudflare.remove.mockImplementation(async (key) => {
        if (key === 'uid_250') {
          throw new Error('provider down');
        }
      });
      await svc.scheduleVideoRemoval('org_1', keys(0, 401));
      const starts = entries.splice(0).map(({ meta }) => meta!.videos);
      const payloads = at.mock.calls.map(([, , , payload]) => payload);

      for (const payload of [...payloads].reverse()) {
        await run(payload).catch(() => {});
      }

      const ends = entries.filter(({ level }) => level === 'info').map(({ meta }) => meta);
      expect(starts).toHaveLength(3);
      expect(ends).toEqual([
        { orgId: 'org_1', videos: starts[2], removed: 1, failed: 0 },
        { orgId: 'org_1', videos: starts[1], removed: 199, failed: 1 },
        { orgId: 'org_1', videos: starts[0], removed: 200, failed: 0 },
      ]);
    });

    it('the job removes five videos at a time', async () => {
      const { run, cloudflare } = removing();
      let open = 0;
      let most = 0;
      cloudflare.remove.mockImplementation(async () => {
        open += 1;
        most = Math.max(most, open);
        await new Promise((resolve) => setTimeout(resolve, 10));
        open -= 1;
      });

      const done = run({ orgId: 'org_1', videos: keys(0, 12) });
      await vi.advanceTimersByTimeAsync(100);
      await done;

      expect(most).toBe(5);
      expect(cloudflare.remove).toHaveBeenCalledTimes(12);
    });

    it('a host that is not wired is a warning with the org, the host and the key', async () => {
      const { run, cloudflare, entries } = removing();

      await run({
        orgId: 'org_1',
        videos: [
          { host: 'mux', key: 'upl_1' },
          { host: 'cloudflare', key: 'uid_1' },
        ],
      });

      expect(cloudflare.remove.mock.calls).toEqual([['uid_1']]);
      expect(entries.filter((e) => e.level === 'warn').map((e) => e.meta)).toEqual([
        { orgId: 'org_1', host: 'mux', key: 'upl_1' },
      ]);
    });

    it('a remove that throws is logged, the rest go on, and the run fails at its end', async () => {
      const { run, cloudflare, entries } = removing();
      cloudflare.remove.mockImplementation(async (key) => {
        if (key === 'uid_1') {
          throw new Error('provider down');
        }
      });

      await expect(run({ orgId: 'org_1', videos: keys(0, 8) })).rejects.toThrow(
        '1 videos could not be removed at their hosts',
      );

      expect(cloudflare.remove).toHaveBeenCalledTimes(8);
      expect(entries.filter((e) => e.level === 'error').map((e) => e.meta)).toEqual([
        { orgId: 'org_1', host: 'cloudflare', key: 'uid_1', error: 'provider down' },
      ]);
    });

    it('the job refuses a payload it did not schedule', async () => {
      const { run, cloudflare } = removing();

      for (const payload of [
        null,
        { orgId: 'org_1' },
        { orgId: 'org_1', videos: [{ key: 'a' }] },
      ]) {
        await expect(run(payload)).rejects.toThrow('not a video removal payload');
      }
      expect(cloudflare.remove).not.toHaveBeenCalled();
    });
  });

  describe('refreshing a video', () => {
    const pending = (over: Partial<Asset> = {}) =>
      video({ status: 'pending', uploadExpiresAt: new Date('2026-12-23T18:00:00Z'), ...over });
    const processing = (over: Partial<Asset> = {}) => video({ status: 'processing', ...over });
    const errors = (entries: { level: string }[]) => entries.filter((e) => e.level === 'error');

    it('awaiting-upload changes nothing', async () => {
      const { svc, assets, appended } = wired();
      assets.push(pending());

      const refreshed = await svc.refreshVideo('org_1', 'asset_1');

      expect(refreshed).toEqual(pending({ checkedAt: NOW }));
      expect(assets).toEqual([pending({ checkedAt: NOW })]);
      expect(appended).toEqual([]);
    });

    it('a pending video whose bytes arrived becomes processing', async () => {
      const { svc, assets, appended, cloudflare } = wired();
      assets.push(pending());
      cloudflare.uploaded.mockResolvedValue({ state: 'processing', percent: 12 });

      const refreshed = await svc.refreshVideo('org_1', 'asset_1');

      expect(cloudflare.uploaded.mock.calls).toEqual([
        [{ orgId: 'org_1', assetId: 'asset_1', key: 'uid_1' }],
      ]);
      expect(cloudflare.status).not.toHaveBeenCalled();
      expect(refreshed).toMatchObject({ status: 'processing', processingPercent: 12 });
      expect(assets).toEqual([refreshed]);
      expect(appended.map((e) => [e.type, e.data])).toEqual([['asset.processing', refreshed]]);
    });

    it('a processing video with a higher percent emits progressed', async () => {
      const { svc, assets, appended, cloudflare } = wired();
      assets.push(processing({ processingPercent: 12 }));
      cloudflare.status.mockResolvedValue({ state: 'processing', percent: 40 });

      const refreshed = await svc.refreshVideo('org_1', 'asset_1');

      expect(refreshed).toMatchObject({ status: 'processing', processingPercent: 40 });
      expect(appended.map((e) => [e.type, e.data])).toEqual([
        ['asset.processing.progressed', { ...refreshed, percent: 40 }],
      ]);
    });

    it('the same or a lower percent emits nothing', async () => {
      const { svc, repo, assets, appended, cloudflare } = wired();
      assets.push(processing({ processingPercent: 40 }));

      for (const percent of [40, 30]) {
        cloudflare.status.mockResolvedValue({ state: 'processing', percent });
        await svc.refreshVideo('org_1', 'asset_1');
      }

      expect(assets[0]?.processingPercent).toBe(40);
      expect(repo.raisePercent).not.toHaveBeenCalled();
      expect(appended).toEqual([]);
    });

    it('a replaced key is saved and emits nothing', async () => {
      const { svc, assets, appended, cloudflare } = wired();
      assets.push(processing({ key: 'upload:up_1' }));
      cloudflare.status.mockResolvedValue({ state: 'processing', key: 'asset:a1:p1' });

      const refreshed = await svc.refreshVideo('org_1', 'asset_1');

      expect(refreshed).toMatchObject({ status: 'processing', key: 'asset:a1:p1' });
      expect(assets[0]?.key).toBe('asset:a1:p1');
      expect(appended).toEqual([]);
    });

    it('a ready answer saves the key, the size, the type and the duration', async () => {
      const { svc, assets, appended, cloudflare } = wired();
      assets.push(processing({ key: 'upload:up_1', processingPercent: 90 }));
      cloudflare.status.mockResolvedValue({
        state: 'ready',
        key: 'asset:a1:p1',
        size: 1400000000,
        contentType: 'video/mp4',
        durationSeconds: 780,
      });

      const refreshed = await svc.refreshVideo('org_1', 'asset_1');

      expect(refreshed).toMatchObject({
        status: 'ready',
        kind: 'video',
        key: 'asset:a1:p1',
        size: 1400000000,
        contentType: 'video/mp4',
        durationSeconds: 780,
        processingPercent: null,
      });
      expect(assets).toEqual([refreshed]);
      expect(appended.map((e) => [e.type, e.data])).toEqual([['asset.ready', refreshed]]);
    });

    it('a ready answer without size or type keeps what was registered', async () => {
      const { svc, assets, cloudflare } = wired();
      assets.push(processing());
      cloudflare.status.mockResolvedValue({ state: 'ready', durationSeconds: 780 });

      expect(await svc.refreshVideo('org_1', 'asset_1')).toMatchObject({
        status: 'ready',
        key: 'uid_1',
        size: 1503238553,
        contentType: 'video/mp4',
        durationSeconds: 780,
      });
    });

    it.each([
      [33.3, 33],
      [99.6, 100],
      [101, 100],
      [-4, 0],
      [Number.NaN, null],
      [Number.POSITIVE_INFINITY, null],
    ])('a percent of %s is kept as %s', async (percent, kept) => {
      for (const status of ['pending', 'processing'] as const) {
        const { svc, assets, cloudflare, entries } = wired();
        assets.push(video({ status }));
        cloudflare.uploaded.mockResolvedValue({ state: 'processing', percent });
        cloudflare.status.mockResolvedValue({ state: 'processing', percent });

        expect(await svc.confirm('asset_1', owner)).toMatchObject({
          status: 'processing',
          processingPercent: kept,
        });
        expect(errors(entries)).toEqual([]);
      }
    });

    it.each([
      ['a negative duration', { durationSeconds: -1 }, { durationSeconds: null }],
      [
        'a duration that is not a number',
        { durationSeconds: Number.NaN },
        { durationSeconds: null },
      ],
      ['an endless duration', { durationSeconds: Infinity }, { durationSeconds: null }],
      ['a fractional duration', { durationSeconds: 780.25 }, { durationSeconds: 780.25 }],
      ['a fractional size', { durationSeconds: 780, size: 10.5 }, { size: 1503238553 }],
      ['a negative size', { durationSeconds: 780, size: -1 }, { size: 1503238553 }],
      ['a size of 0', { durationSeconds: 780, size: 0 }, { size: 0 }],
      ['an empty key', { durationSeconds: 780, key: '' }, { key: 'uid_1' }],
      ['a key of spaces', { durationSeconds: 780, key: '  ' }, { key: 'uid_1' }],
    ])('a ready answer with %s makes the video ready', async (_name, answer, kept) => {
      const { svc, assets, appended, cloudflare } = wired();
      assets.push(processing());
      cloudflare.status.mockResolvedValue({ state: 'ready', ...answer });

      expect(await svc.confirm('asset_1', owner)).toMatchObject({ status: 'ready', ...kept });

      expect(assets[0]).toMatchObject({ status: 'ready', ...kept });
      expect(appended.map((e) => e.type)).toEqual(['asset.ready']);
    });

    it('an empty key in a processing answer keeps the key', async () => {
      const { svc, assets, appended, cloudflare } = wired();
      assets.push(pending());
      cloudflare.uploaded.mockResolvedValue({ state: 'processing', key: '' });
      cloudflare.status.mockResolvedValue({ state: 'processing', key: '' });

      await svc.refreshVideo('org_1', 'asset_1');
      await svc.refreshVideo('org_1', 'asset_1');

      expect(assets[0]).toMatchObject({ status: 'processing', key: 'uid_1' });
      expect(appended.map((e) => e.type)).toEqual(['asset.processing']);
    });

    it('a stored type that is not one type keeps the registered one, and the kind stays video', async () => {
      for (const [stored, saved] of [
        ['video/mp4, video/mp4', 'video/mp4'],
        ['video/mp4,text/plain', 'video/quicktime'],
        ['application/octet-stream', 'application/octet-stream'],
      ] as const) {
        const { svc, assets, cloudflare } = wired();
        assets.push(processing({ contentType: 'video/quicktime' }));
        cloudflare.status.mockResolvedValue({
          state: 'ready',
          contentType: stored,
          durationSeconds: null,
        });

        expect(await svc.refreshVideo('org_1', 'asset_1')).toMatchObject({
          status: 'ready',
          kind: 'video',
          contentType: saved,
        });
      }
    });

    it('a pending video that is ready at once emits asset.ready and no asset.processing', async () => {
      const { svc, assets, appended } = wired();
      assets.push(pending({ host: 'storage', key: 'org/org_1/video/asset_1/lesson-1.mp4' }));

      expect(await svc.refreshVideo('org_1', 'asset_1')).toMatchObject({
        status: 'ready',
        kind: 'video',
        size: 42,
        durationSeconds: null,
      });
      expect(appended.map((e) => e.type)).toEqual(['asset.ready']);
    });

    it('a failed answer saves the reason and emits asset.failed with the stage and the code', async () => {
      for (const code of ['ERR_DURATION_EXCEED_CONSTRAINT', undefined]) {
        const { svc, assets, appended, cloudflare } = wired();
        assets.push(processing({ processingPercent: 5 }));
        cloudflare.status.mockResolvedValue({
          state: 'failed',
          stage: 'processing',
          reason: 'too long',
          ...(code ? { code } : {}),
        });

        const refreshed = await svc.refreshVideo('org_1', 'asset_1');

        expect(refreshed).toMatchObject({
          status: 'failed',
          failureReason: 'too long',
          processingPercent: null,
        });
        expect(appended.map((e) => [e.type, e.data])).toEqual([
          ['asset.failed', { ...refreshed, stage: 'processing', code: code ?? null }],
        ]);
      }
    });

    it('a failed video asks no host', async () => {
      const { svc, repo, assets, cloudflare } = wired();
      const failed = video({ status: 'failed', failureReason: 'too long' });
      assets.push(failed);

      expect(await svc.refreshVideo('org_1', 'asset_1')).toEqual(failed);

      expect(cloudflare.uploaded).not.toHaveBeenCalled();
      expect(cloudflare.status).not.toHaveBeenCalled();
      expect(repo.markChecked).not.toHaveBeenCalled();
    });

    it('two refreshes at once leave one transition and one event', async () => {
      const answers: [VideoStatus, string][] = [
        [{ state: 'processing' }, 'asset.processing'],
        [{ state: 'ready', durationSeconds: 780 }, 'asset.ready'],
        [{ state: 'failed', stage: 'upload', reason: 'refused' }, 'asset.failed'],
      ];
      for (const [answer, event] of answers) {
        const { svc, assets, appended, cloudflare } = wired();
        assets.push(pending());
        cloudflare.uploaded.mockResolvedValue(answer);

        const [first, second] = await Promise.all([
          svc.refreshVideo('org_1', 'asset_1'),
          svc.refreshVideo('org_1', 'asset_1'),
        ]);

        expect(cloudflare.uploaded).toHaveBeenCalledTimes(2);
        expect(appended.map((e) => e.type)).toEqual([event]);
        expect(first?.status).toBe(answer.state);
        expect(second).toEqual(first);
      }
    });

    it('a host that throws is logged and changes nothing', async () => {
      const { svc, assets, appended, cloudflare, entries } = wired();
      assets.push(processing({ processingPercent: 12 }));
      cloudflare.status.mockRejectedValue(new Error('provider down'));

      expect(await svc.refreshVideo('org_1', 'asset_1')).toEqual(
        processing({ processingPercent: 12, checkedAt: NOW }),
      );

      expect(appended).toEqual([]);
      expect(errors(entries)).toEqual([
        expect.objectContaining({
          meta: expect.objectContaining({
            orgId: 'org_1',
            assetId: 'asset_1',
            host: 'cloudflare',
            error: 'provider down',
          }),
        }),
      ]);
    });

    it('a video on a host that is not wired is logged and changes nothing', async () => {
      const { svc, assets, appended, entries } = wired();
      assets.push(processing({ host: 'mux' }));

      expect(await svc.refreshVideo('org_1', 'asset_1')).toEqual(processing({ host: 'mux' }));

      expect(assets).toEqual([processing({ host: 'mux' })]);
      expect(appended).toEqual([]);
      expect(errors(entries)).toEqual([
        expect.objectContaining({
          meta: expect.objectContaining({ host: 'mux', assetId: 'asset_1' }),
        }),
      ]);
    });

    it('a refresh for another host does nothing', async () => {
      const { svc, assets, cloudflare } = wired();
      assets.push(processing());

      expect(await svc.refreshVideo('org_1', 'asset_1', 'mux')).toEqual(processing());

      expect(cloudflare.status).not.toHaveBeenCalled();
      expect(assets).toEqual([processing()]);
    });

    it('a file that is not a library video is returned as it is, and an unknown asset is null', async () => {
      const { svc, assets, files } = wired();
      const image = video({ kind: 'image', host: 'storage', status: 'pending' });
      const clip = video({ id: 'asset_2', source: 'member', host: 'storage', status: 'pending' });
      assets.push(image, clip);

      expect(await svc.refreshVideo('org_1', 'asset_1')).toEqual(image);
      expect(await svc.refreshVideo('org_1', 'asset_2')).toEqual(clip);
      expect(await svc.refreshVideo('org_1', 'asset_gone')).toBeNull();
      expect(files.uploaded).not.toHaveBeenCalled();
    });

    const ranOut = (secondsAgo: number) => new Date(NOW.getTime() - secondsAgo * 1000);
    const DAY = 24 * 60 * 60;

    it('a pending video whose link ran out less than a day ago stays pending', async () => {
      for (const secondsAgo of [1, 10 * 60, DAY - 1]) {
        const { svc, assets, appended } = wired();
        const slow = pending({ uploadExpiresAt: ranOut(secondsAgo) });
        assets.push(slow);

        expect(await svc.refreshVideo('org_1', 'asset_1')).toEqual({ ...slow, checkedAt: NOW });

        expect(assets).toEqual([{ ...slow, checkedAt: NOW }]);
        expect(appended).toEqual([]);
      }
    });

    it('a pending video whose link ran out fails at stage upload', async () => {
      for (const secondsAgo of [DAY, DAY + 1]) {
        const uploadExpiresAt = ranOut(secondsAgo);
        const { svc, assets, appended, files } = wired();
        files.uploaded.mockResolvedValue({ state: 'awaiting-upload' });
        assets.push(
          pending({ uploadExpiresAt }),
          pending({ id: 'asset_file', host: 'storage', uploadExpiresAt }),
        );

        const refreshed = await svc.refreshVideo('org_1', 'asset_1');

        expect(refreshed).toMatchObject({ status: 'failed', failureReason: expect.any(String) });
        expect(appended.map((e) => [e.type, e.data])).toEqual([
          ['asset.failed', { ...refreshed, stage: 'upload', code: null }],
        ]);
        expect(await svc.refreshVideo('org_1', 'asset_file')).toMatchObject({ status: 'pending' });
        expect(appended).toHaveLength(1);
      }
    });

    it('a stale awaiting-upload does not fail a video that has just started processing', async () => {
      const { svc, assets, appended, cloudflare } = wired();
      assets.push(pending({ uploadExpiresAt: ranOut(DAY + 1) }));
      let answerFirst = (_status: VideoStatus) => {};
      cloudflare.uploaded
        .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
        .mockResolvedValueOnce({ state: 'processing', percent: 3 });

      const first = svc.refreshVideo('org_1', 'asset_1');
      await vi.advanceTimersByTimeAsync(0);
      await svc.refreshVideo('org_1', 'asset_1');
      answerFirst({ state: 'awaiting-upload' });

      expect(await first).toMatchObject({ status: 'processing', processingPercent: 3 });
      expect(assets[0]?.status).toBe('processing');
      expect(appended.map((e) => e.type)).toEqual(['asset.processing']);
    });

    it('a key the host answers after the video was deleted is removed at the host', async () => {
      const answers: [Asset, VideoStatus][] = [
        [pending(), { state: 'processing', key: 'uid_1#job_1' }],
        [processing(), { state: 'processing', key: 'uid_1#job_1' }],
        [processing(), { state: 'ready', key: 'uid_1#job_1', durationSeconds: 780 }],
      ];
      for (const [row, answer] of answers) {
        const { svc, assets, appended, cloudflare, entries } = wired();
        assets.push(row);
        const deleteThenAnswer = async () => {
          assets.splice(0);
          return answer;
        };
        cloudflare.uploaded.mockImplementation(deleteThenAnswer);
        cloudflare.status.mockImplementation(deleteThenAnswer);
        cloudflare.remove.mockRejectedValue(new Error('provider down'));

        expect(await svc.refreshVideo('org_1', 'asset_1')).toBeNull();

        expect(cloudflare.remove.mock.calls).toEqual([['uid_1#job_1']]);
        expect(appended).toEqual([]);
        expect(errors(entries)).toEqual([
          expect.objectContaining({
            meta: expect.objectContaining({ host: 'cloudflare', key: 'uid_1#job_1' }),
          }),
        ]);
      }
    });

    it('a video that lost a race but still exists is not removed at its host', async () => {
      const { svc, assets, cloudflare } = wired();
      assets.push(pending());
      cloudflare.uploaded.mockResolvedValue({ state: 'processing', key: 'uid_1#job_1' });

      await Promise.all([
        svc.refreshVideo('org_1', 'asset_1'),
        svc.refreshVideo('org_1', 'asset_1'),
      ]);

      expect(cloudflare.remove).not.toHaveBeenCalled();
    });

    it('confirm asks uploaded for a pending video and status for a processing one', async () => {
      const { svc, assets, cloudflare } = wired();
      assets.push(pending());
      cloudflare.uploaded.mockResolvedValue({ state: 'processing' });

      expect(await svc.confirm('asset_1', owner)).toMatchObject({ status: 'processing' });
      expect(cloudflare.uploaded).toHaveBeenCalledTimes(1);
      expect(cloudflare.status).not.toHaveBeenCalled();

      expect(await svc.confirm('asset_1', owner)).toMatchObject({ status: 'processing' });
      await svc.confirm('asset_1', owner);
      expect(cloudflare.uploaded).toHaveBeenCalledTimes(1);
      expect(cloudflare.status).toHaveBeenCalledTimes(2);
    });

    it('confirm on the storage host lets its error through', async () => {
      const { svc, assets, appended, files } = wired();
      assets.push(pending({ host: 'storage' }));
      const down = new Error('storage down');
      files.uploaded.mockRejectedValue(down);

      await expect(svc.confirm('asset_1', owner)).rejects.toBe(down);

      expect(assets[0]?.status).toBe('pending');
      expect(appended).toEqual([]);
    });

    it('confirm on another host logs its error and returns the video as it was', async () => {
      const { svc, assets, cloudflare, entries } = wired();
      assets.push(pending());
      cloudflare.uploaded.mockRejectedValue(new Error('provider down'));

      expect(await svc.confirm('asset_1', owner)).toEqual(pending({ checkedAt: NOW }));

      expect(errors(entries)).toHaveLength(1);
    });

    it('confirm of a ready or failed video asks no host', async () => {
      for (const status of ['ready', 'failed'] as const) {
        const { svc, assets, cloudflare } = wired();
        assets.push(video({ status }));

        expect(await svc.confirm('asset_1', owner)).toEqual(video({ status }));

        expect(cloudflare.uploaded).not.toHaveBeenCalled();
        expect(cloudflare.status).not.toHaveBeenCalled();
      }
    });

    it('confirm keeps its permission rules', async () => {
      const { svc, assets, storage, files, cloudflare } = wired();
      assets.push(pending({ contentId: 'crs_1' }));

      await expect(svc.confirm('asset_1', uploader('ou_2', 'org_1'))).rejects.toThrow(
        ForbiddenError,
      );
      expect(cloudflare.uploaded).not.toHaveBeenCalled();

      const clip = await svc.requestUpload({ ...LESSON, source: 'member' }, owner);
      vi.mocked(storage.stat).mockImplementation(async (key) => ({
        key,
        size: 10,
        contentType: 'video/mp4',
      }));
      const confirmed = await svc.confirm(clip.asset.id, owner);
      expect(confirmed).toMatchObject({ status: 'ready', source: 'member' });
      expect(storage.copy).toHaveBeenCalledTimes(1);
      expect(files.uploaded).not.toHaveBeenCalled();
    });

    describe('from a notification', () => {
      const REQUEST = { headers: { 'mux-signature': 't=1,v1=x' }, rawBody: Buffer.from('{}') };

      function notified(named: VideoNotification | null) {
        const { logger, entries } = createCapturingLogger();
        const notification = vi.fn<NonNullable<VideoHost['notification']>>(async () => named);
        const mux = { ...cloudflareHost(), id: 'mux', notification };
        const cloudflare = cloudflareHost();
        const built = service({ hosts: [cloudflare, mux], activeHost: 'mux', logger });
        return { ...built, mux, cloudflare, entries };
      }

      it('a ready video fails only at stage missing', async () => {
        const { svc, assets, appended, mux } = notified({ orgId: 'org_1', assetId: 'asset_1' });
        const ready = video({ host: 'mux', checkedAt: NOW });
        assets.push(video({ host: 'mux' }));
        const answers: VideoStatus[] = [
          { state: 'processing', key: 'asset:a1:p1', percent: 10 },
          { state: 'ready', key: 'asset:a1:p1', durationSeconds: 5 },
          { state: 'failed', stage: 'processing', reason: 'bad input' },
        ];
        for (const answer of answers) {
          mux.status.mockResolvedValueOnce(answer);
          await svc.videoNotification('mux', REQUEST);
          expect(assets).toEqual([ready]);
        }
        expect(mux.status).toHaveBeenCalledTimes(3);
        expect(appended).toEqual([]);

        mux.status.mockResolvedValue({ state: 'failed', stage: 'missing', reason: 'gone' });
        await svc.videoNotification('mux', REQUEST);
        await svc.videoNotification('mux', REQUEST);

        expect(assets).toEqual([{ ...ready, status: 'failed', failureReason: 'gone' }]);
        expect(appended.map((e) => [e.type, e.data])).toEqual([
          ['asset.failed', { ...assets[0], stage: 'missing', code: null }],
        ]);
      });

      it('a ready video is refreshed by nothing else', async () => {
        const { svc, assets, mux } = notified(null);
        assets.push(video({ host: 'mux' }));

        expect(await svc.refreshVideo('org_1', 'asset_1')).toEqual(video({ host: 'mux' }));

        expect(mux.status).not.toHaveBeenCalled();
      });

      it('a notification that names an org and an asset refreshes it with the host id', async () => {
        const { svc, assets, mux } = notified({ orgId: 'org_1', assetId: 'asset_1' });
        assets.push(processing({ host: 'mux' }));

        await svc.videoNotification('mux', REQUEST);

        expect(mux.notification.mock.calls).toEqual([[REQUEST]]);
        expect(mux.status.mock.calls).toEqual([
          [{ orgId: 'org_1', assetId: 'asset_1', key: 'uid_1' }],
        ]);
      });

      it('a notification that names a key is resolved by host and key', async () => {
        const { svc, repo, assets, appended, mux } = notified({ key: 'upload:up_1' });
        assets.push(pending({ host: 'mux', key: 'upload:up_1' }));
        mux.uploaded.mockResolvedValue({ state: 'processing', key: 'asset:a1:p1' });

        await svc.videoNotification('mux', REQUEST);

        expect(vi.mocked(repo.findByHostKey).mock.calls).toEqual([['mux', 'upload:up_1']]);
        expect(assets[0]).toMatchObject({ status: 'processing', key: 'asset:a1:p1' });
        expect(appended.map((e) => e.type)).toEqual(['asset.processing']);
      });

      it("a notification for one host naming another host's asset changes nothing", async () => {
        const { svc, assets, appended, mux, cloudflare } = notified({
          orgId: 'org_1',
          assetId: 'asset_1',
        });
        assets.push(processing());

        await svc.videoNotification('mux', REQUEST);

        expect(mux.status).not.toHaveBeenCalled();
        expect(cloudflare.status).not.toHaveBeenCalled();
        expect(assets).toEqual([processing()]);
        expect(appended).toEqual([]);
      });

      it('a notification for no video or for an asset that is gone does nothing', async () => {
        for (const named of [
          null,
          { orgId: 'org_1', assetId: 'asset_gone' },
          { key: 'upload:gone' },
        ]) {
          const { svc, appended, mux } = notified(named);

          await expect(svc.videoNotification('mux', REQUEST)).resolves.toBeUndefined();

          expect(mux.status).not.toHaveBeenCalled();
          expect(appended).toEqual([]);
        }
      });

      it("a notification lets the host's error through", async () => {
        const { svc, assets, appended, mux } = notified({ orgId: 'org_1', assetId: 'asset_1' });
        assets.push(processing({ host: 'mux' }));
        const down = new Error('provider down');
        mux.status.mockRejectedValue(down);

        await expect(svc.videoNotification('mux', REQUEST)).rejects.toBe(down);
        expect(appended).toEqual([]);

        const forged = new InvalidVideoNotificationError('signature');
        mux.notification.mockRejectedValue(forged);
        await expect(svc.videoNotification('mux', REQUEST)).rejects.toBe(forged);
      });

      it('a notification for a host that is not wired, or without notification, is not found', async () => {
        const { svc } = notified(null);

        await expect(svc.videoNotification('bunny', REQUEST)).rejects.toThrow(NotFoundError);
        await expect(svc.videoNotification('cloudflare', REQUEST)).rejects.toThrow(NotFoundError);
      });
    });

    describe('from the job', () => {
      function due(count: number) {
        const built = wired();
        const ids = Array.from({ length: count }, (_, i) => `asset_${i + 1}`);
        built.assets.push(...ids.map((id) => processing({ id, key: `uid_${id}` })));
        vi.mocked(built.repo.dueVideos).mockResolvedValue(
          ids.map((id) => ({ orgId: 'org_1', id, host: 'cloudflare' })),
        );
        built.cloudflare.status.mockResolvedValue({ state: 'ready', durationSeconds: 780 });
        const summary = () =>
          built.entries.filter((e) => e.msg === 'due videos refreshed').map((e) => e.meta);
        return { ...built, summary };
      }

      it('refreshDueVideos refreshes each due video and survives one that fails', async () => {
        const { svc, repo, assets, entries, summary } = due(3);
        const mark = repo.markChecked.bind(repo);
        repo.markChecked = async (orgId, id, at) => {
          if (id === 'asset_2') {
            throw new Error('connection terminated');
          }
          await mark(orgId, id, at);
        };

        expect(await svc.refreshDueVideos(NOW)).toEqual({ refreshed: 2, failed: 1 });

        expect(vi.mocked(repo.dueVideos).mock.calls).toEqual([[NOW, 100, 'storage']]);
        expect(assets.map((a) => a.status)).toEqual(['ready', 'processing', 'ready']);
        expect(errors(entries)).toEqual([
          expect.objectContaining({
            meta: expect.objectContaining({
              orgId: 'org_1',
              assetId: 'asset_2',
              error: 'connection terminated',
            }),
          }),
        ]);
        expect(summary()).toEqual([{ refreshed: 2, failed: 1, left: 0 }]);
      });

      it('refreshDueVideos stamps the time of the run', async () => {
        const { svc, assets } = due(3);
        const at = new Date('2026-12-23T11:59:00Z');

        await svc.refreshDueVideos(at);

        expect(assets.map((a) => a.checkedAt)).toEqual([at, at, at]);
      });

      it('refreshDueVideos goes on past a host that throws', async () => {
        const { svc, assets, cloudflare, entries } = due(8);
        cloudflare.status.mockRejectedValueOnce(new Error('provider down'));

        expect(await svc.refreshDueVideos(NOW)).toEqual({ refreshed: 7, failed: 1 });

        expect(assets.filter((a) => a.status === 'ready')).toHaveLength(7);
        expect(errors(entries)).toHaveLength(1);
      });

      it('refreshDueVideos logs one line for each host that is not wired and reads none of its videos', async () => {
        const { svc, repo, assets, entries, summary } = due(6);
        const hosts = ['mux', 'mux', 'bunny', 'mux', 'cloudflare', 'cloudflare'];
        vi.mocked(repo.dueVideos).mockResolvedValue(
          hosts.map((host, i) => ({ orgId: 'org_1', id: `asset_${i + 1}`, host })),
        );
        hosts.forEach((host, i) => Object.assign(assets[i]!, { host }));
        const before = assets.slice(0, 4).map((a) => ({ ...a }));
        const find = vi.spyOn(repo, 'findById');

        expect(await svc.refreshDueVideos(NOW)).toEqual({ refreshed: 2, failed: 0 });

        expect(find.mock.calls.map(([, id]) => id)).toEqual(['asset_5', 'asset_6']);
        expect(assets.slice(0, 4)).toEqual(before);
        expect(entries.filter((e) => e.level === 'error').map((e) => e.meta)).toEqual([
          { host: 'mux', skipped: 3 },
          { host: 'bunny', skipped: 1 },
        ]);
        expect(summary()).toEqual([{ refreshed: 2, failed: 0, left: 0 }]);
      });

      it('two fires 59.5 seconds apart both refresh a video that is due every minute', async () => {
        const { svc, repo, assets, cloudflare } = due(1);
        cloudflare.status.mockResolvedValue({ state: 'processing' });
        vi.mocked(repo.dueVideos).mockImplementation(async (now) =>
          assets
            .filter((a) => (a.checkedAt ?? a.createdAt).getTime() <= now.getTime() - 60_000)
            .map(({ orgId, id, host }) => ({ orgId, id, host })),
        );

        await svc.refreshDueVideos(new Date('2026-12-23T12:01:00.700Z'));
        await svc.refreshDueVideos(new Date('2026-12-23T12:02:00.200Z'));

        expect(cloudflare.status).toHaveBeenCalledTimes(2);
        expect(assets[0]?.checkedAt).toEqual(new Date('2026-12-23T12:02:00Z'));
      });

      it('refreshDueVideos starts no refresh once its time budget has passed', async () => {
        const { svc, repo, assets, cloudflare, summary } = due(6);
        const find = repo.findById.bind(repo);
        repo.findById = vi.fn(async (orgId: string, id: string) => {
          if (id === 'asset_3') {
            vi.setSystemTime(new Date(NOW.getTime() + 40_000));
          }
          return find(orgId, id);
        });

        expect(await svc.refreshDueVideos(NOW)).toEqual({ refreshed: 3, failed: 0 });

        expect(cloudflare.status).toHaveBeenCalledTimes(3);
        expect(assets.map((a) => a.checkedAt !== null)).toEqual([
          true,
          true,
          true,
          false,
          false,
          false,
        ]);
        expect(summary()).toEqual([{ refreshed: 3, failed: 0, left: 3 }]);
      });

      it('refreshDueVideos has at most five refreshes in flight and lets them finish', async () => {
        const { svc, assets, cloudflare, summary } = due(12);
        const waiting: (() => void)[] = [];
        let inFlight = 0;
        let most = 0;
        cloudflare.status.mockImplementation(async () => {
          inFlight += 1;
          most = Math.max(most, inFlight);
          await new Promise<void>((resolve) => waiting.push(resolve));
          inFlight -= 1;
          return { state: 'ready', durationSeconds: 780 };
        });

        const run = svc.refreshDueVideos(NOW);
        await vi.advanceTimersByTimeAsync(0);
        expect(inFlight).toBe(5);
        waiting.splice(0).forEach((finish) => finish());
        await vi.advanceTimersByTimeAsync(0);
        expect(inFlight).toBe(5);
        vi.setSystemTime(new Date(NOW.getTime() + 41_000));
        waiting.splice(0).forEach((finish) => finish());

        expect(await run).toEqual({ refreshed: 10, failed: 0 });
        expect(most).toBe(5);
        expect(assets.filter((a) => a.status === 'ready')).toHaveLength(10);
        expect(summary()).toEqual([{ refreshed: 10, failed: 0, left: 2 }]);
      });

      it('refreshDueVideos with nothing due asks no host and logs nothing', async () => {
        const { svc, cloudflare, entries } = due(0);

        expect(await svc.refreshDueVideos(NOW)).toEqual({ refreshed: 0, failed: 0 });

        expect(cloudflare.status).not.toHaveBeenCalled();
        expect(entries).toEqual([]);
      });
    });
  });

  describe('reporting usage', () => {
    const RUN = new Date('2026-12-24T14:00:00Z');
    const DAY = 24 * 60 * 60 * 1000;
    const UNREAD: VideoUsage = { deliveredSeconds: null, storedSeconds: null, storedBytes: null };
    const sums = (orgId: string) => ({
      orgId,
      videos: 1,
      storedSeconds: 780,
      storedBytes: 1503238553,
    });

    function reporting(onHost: Record<string, string[]> = { cloudflare: ['org_1', 'org_2'] }) {
      const { logger, entries } = createCapturingLogger();
      const { repo } = fakeRepo();
      const saved = new Set<string>();
      vi.mocked(repo.videoUsageByOrg).mockImplementation(async (host, day) =>
        (onHost[host] ?? []).filter((orgId) => !saved.has(`${orgId} ${host} ${day}`)).map(sums),
      );
      vi.mocked(repo.insertUsageReport).mockImplementation(async ({ orgId, host, day }) => {
        saved.add(`${orgId} ${host} ${day}`);
        return true;
      });
      const { uow, appended } = fakeUow(repo);
      const run = vi.spyOn(uow, 'run');
      const usage = vi.fn<NonNullable<VideoHost['usage']>>(async () => ({}));
      const cloudflare = { ...cloudflareHost(), usage };
      const { svc } = service({
        repo,
        uow,
        hosts: [storageHost(fakeStorage()), cloudflare],
        activeHost: 'cloudflare',
        logger,
      });
      const reports = () => appended.map(({ type, data }) => ({ type, data }));
      return { svc, repo, run, usage, reports, entries };
    }

    const reported = (
      orgId: string,
      host: string,
      provider: VideoUsage = UNREAD,
      providerRead = true,
      day = '2026-12-23',
    ) => ({
      type: 'asset.usage.reported',
      data: { ...sums(orgId), host, day, provider, providerRead },
    });

    it('reports the UTC day before the run', async () => {
      const { svc, usage, reports } = reporting();

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 2, failed: 0 });

      expect(usage.mock.calls).toEqual([
        [
          {
            orgIds: ['org_1', 'org_2'],
            from: new Date('2026-12-23T00:00:00.000Z'),
            to: new Date('2026-12-24T00:00:00.000Z'),
          },
        ],
      ]);
      expect(reports().map(({ data }) => (data as { day: string }).day)).toEqual([
        '2026-12-23',
        '2026-12-23',
      ]);
    });

    it('emits one asset.usage.reported per org and host with the LMS figures', async () => {
      const { svc, repo, reports } = reporting({
        cloudflare: ['org_1', 'org_2'],
        storage: ['org_1'],
      });

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 3, failed: 0 });

      const expected = [
        reported('org_1', 'cloudflare'),
        reported('org_2', 'cloudflare'),
        reported('org_1', 'storage'),
      ];
      expect(reports()).toHaveLength(3);
      expect(reports()).toEqual(expect.arrayContaining(expected));
      const saved = vi.mocked(repo.insertUsageReport).mock.calls.map(([report]) => report);
      expect(saved).toHaveLength(3);
      expect(saved).toEqual(expect.arrayContaining(expected.map(({ data }) => data)));
    });

    it("carries the provider's figures", async () => {
      const { svc, usage, reports } = reporting({ cloudflare: ['org_1'] });
      const provider = { deliveredSeconds: 600, storedSeconds: 780, storedBytes: null };
      usage.mockResolvedValue({ org_1: provider });

      await svc.reportVideoUsage(RUN);

      expect(reports()).toEqual([reported('org_1', 'cloudflare', provider)]);
    });

    it('a figure of zero stays zero and a figure the host could not read stays null', async () => {
      const { svc, usage, reports } = reporting({ cloudflare: ['org_1'] });
      const provider = { deliveredSeconds: null, storedSeconds: 0, storedBytes: 0 };
      usage.mockResolvedValue({ org_1: provider });

      await svc.reportVideoUsage(RUN);

      expect(reports()).toEqual([reported('org_1', 'cloudflare', provider)]);
    });

    it('a figure out of range is null and the rest of the report is saved', async () => {
      const { svc, usage, reports } = reporting();
      usage.mockResolvedValue({
        org_1: { deliveredSeconds: Number.NaN, storedSeconds: 780.5, storedBytes: 10.5 },
        org_2: { deliveredSeconds: 600.25, storedSeconds: -1, storedBytes: Infinity },
      });

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 2, failed: 0 });

      expect(reports()).toEqual([
        reported('org_1', 'cloudflare', { ...UNREAD, storedSeconds: 780.5 }),
        reported('org_2', 'cloudflare', { ...UNREAD, deliveredSeconds: 600.25 }),
      ]);
    });

    it('an org the provider did not answer for gets nulls', async () => {
      const { svc, usage, reports } = reporting();
      const provider = { deliveredSeconds: 600, storedSeconds: 780, storedBytes: null };
      usage.mockResolvedValue({ org_1: provider });

      await svc.reportVideoUsage(RUN);

      expect(reports()).toEqual([
        reported('org_1', 'cloudflare', provider),
        reported('org_2', 'cloudflare', UNREAD),
      ]);
    });

    it('a host without usage gives null provider figures', async () => {
      const { svc, usage, reports } = reporting({ storage: ['org_1'] });

      await svc.reportVideoUsage(RUN);

      expect(reports()).toEqual([reported('org_1', 'storage', UNREAD)]);
      expect(usage).not.toHaveBeenCalled();
    });

    it('an org with no video on a host gets no event', async () => {
      const { svc, repo, usage, reports, entries } = reporting({});

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 0, failed: 0 });

      expect(vi.mocked(repo.videoUsageByOrg).mock.calls).toEqual([
        ['storage', '2026-12-23'],
        ['cloudflare', '2026-12-23'],
      ]);
      expect(repo.insertUsageReport).not.toHaveBeenCalled();
      expect(usage).not.toHaveBeenCalled();
      expect(reports()).toEqual([]);
      expect(entries).toEqual([]);
    });

    it('calls usage once per host', async () => {
      const { svc, usage } = reporting();

      await svc.reportVideoUsage(RUN);

      expect(usage).toHaveBeenCalledTimes(1);
    });

    it('calls the hosts side by side and saves the reports of one that has answered', async () => {
      const { repo } = fakeRepo();
      vi.mocked(repo.videoUsageByOrg).mockImplementation(async () => [sums('org_1')]);
      const { uow, appended } = fakeUow(repo);
      let answer: (usage: Record<string, VideoUsage>) => void = () => {};
      const slow = vi.fn(
        () =>
          new Promise<Record<string, VideoUsage>>((resolve) => {
            answer = resolve;
          }),
      );
      const quick = vi.fn(async () => ({}));
      const { svc } = service({
        repo,
        uow,
        hosts: [
          { ...cloudflareHost(), usage: slow },
          { ...cloudflareHost(), id: 'mux', usage: quick },
        ],
        activeHost: 'cloudflare',
      });
      const hosts = () => appended.map(({ data }) => (data as { host: string }).host);

      const run = svc.reportVideoUsage(RUN);
      await vi.advanceTimersByTimeAsync(0);
      expect(slow).toHaveBeenCalledTimes(1);
      expect(quick).toHaveBeenCalledTimes(1);
      expect(hosts()).toEqual(['mux']);
      answer({});

      expect(await run).toEqual({ reported: 2, failed: 0 });
      expect(hosts()).toEqual(['mux', 'cloudflare']);
    });

    it('passes the orgs in an order that changes each day', async () => {
      const { svc, usage } = reporting();

      await svc.reportVideoUsage(RUN);
      await svc.reportVideoUsage(new Date(RUN.getTime() + DAY));

      expect(usage.mock.calls.map(([{ orgIds }]) => orgIds)).toEqual([
        ['org_1', 'org_2'],
        ['org_2', 'org_1'],
      ]);
    });

    it('a host that reads 600 of 1,020 orgs a run reads every org within 30 days', async () => {
      const orgs = Array.from({ length: 1020 }, (_, i) => `org_${i}`);
      const { svc, repo, usage } = reporting({ cloudflare: orgs });
      vi.mocked(repo.insertUsageReport).mockResolvedValue(false);

      for (let days = 0; days < 30; days++) {
        await svc.reportVideoUsage(new Date(RUN.getTime() + days * DAY));
      }

      const calls = usage.mock.calls.map(([{ orgIds }]) => orgIds);
      expect(calls).toHaveLength(30);
      expect(calls.every((orgIds) => new Set(orgIds).size === 1020)).toBe(true);
      expect(new Set(calls.flatMap((orgIds) => orgIds.slice(0, 600))).size).toBe(1020);
    });

    it('a host that reads 600 orgs a run reads every org within 30 days for any count to 6,000', () => {
      const unread: number[] = [];
      for (let count = 601; count <= 6000; count++) {
        const starts = Array.from({ length: 30 }, (_, days) =>
          firstOfDay(count, new Date(Date.UTC(2026, 11, 23 + days))),
        ).sort((a, b) => a - b);
        const gaps = starts.map((start, i) => (starts[i + 1] ?? starts[0]! + count) - start);
        if (Math.max(...gaps) > 600) {
          unread.push(count);
        }
      }
      expect(unread).toEqual([]);
    });

    it('saves the reports in the order of the day', async () => {
      const { svc, repo, usage } = reporting({ cloudflare: ['org_1', 'org_2', 'org_3'] });

      await svc.reportVideoUsage(new Date(RUN.getTime() + DAY));

      const saves = vi.mocked(repo.insertUsageReport).mock.calls.map(([{ orgId }]) => orgId);
      expect(saves).toEqual(['org_3', 'org_1', 'org_2']);
      expect(usage.mock.calls.map(([{ orgIds }]) => orgIds)).toEqual([saves]);
    });

    it('a run up to noon the next day reports the day it was due for', async () => {
      for (const [at, day] of [
        ['2026-12-24T14:00:00Z', '2026-12-23'],
        ['2026-12-25T01:00:00Z', '2026-12-23'],
        ['2026-12-25T11:59:59Z', '2026-12-23'],
        ['2026-12-25T12:00:00Z', '2026-12-24'],
      ] as const) {
        const { svc, repo, usage } = reporting({ cloudflare: ['org_1'] });

        await svc.reportVideoUsage(new Date(at));

        expect(vi.mocked(repo.insertUsageReport).mock.calls).toEqual([
          [expect.objectContaining({ day })],
        ]);
        expect(usage.mock.calls[0]?.[0].from).toEqual(new Date(`${day}T00:00:00.000Z`));
      }
    });

    it('an org listed with no video is reported with zeros and the figures of the provider', async () => {
      const { svc, repo, usage, reports } = reporting();
      const gone = { orgId: 'org_1', videos: 0, storedSeconds: 0, storedBytes: 0 };
      const provider = { deliveredSeconds: 600, storedSeconds: 0, storedBytes: null };
      vi.mocked(repo.videoUsageByOrg).mockImplementation(async (host) =>
        host === 'cloudflare' ? [gone] : [],
      );
      usage.mockResolvedValue({ org_1: provider });

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 1, failed: 0 });

      expect(usage.mock.calls.map(([{ orgIds }]) => orgIds)).toEqual([['org_1']]);
      expect(reports()).toEqual([
        {
          type: 'asset.usage.reported',
          data: { ...gone, host: 'cloudflare', day: '2026-12-23', provider, providerRead: true },
        },
      ]);
    });

    it('a failed save fails the job, and the next run asks only about that org', async () => {
      const { svc, repo, usage, reports } = reporting();
      vi.mocked(repo.insertUsageReport).mockRejectedValueOnce(new Error('connection terminated'));
      const job = assetsJobs({ assets: svc, orgs: { orgIds: async () => [] } }).find(
        (scheduled) => scheduled.job === VIDEOS_REPORT_USAGE_JOB,
      )!;
      const fire = { id: 'f', startedAt: RUN };

      await expect(job.run(null, fire)).rejects.toThrow('1 video usage reports could not be saved');
      await job.run(null, fire);
      await job.run(null, fire);

      expect(usage.mock.calls.map(([{ orgIds }]) => orgIds)).toEqual([
        ['org_1', 'org_2'],
        ['org_1'],
      ]);
      expect(reports()).toEqual([reported('org_2', 'cloudflare'), reported('org_1', 'cloudflare')]);
    });

    it('a usage call that fails is logged and its figures are null', async () => {
      const { svc, usage, reports, entries } = reporting();
      usage.mockRejectedValue(new Error('provider down'));

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 2, failed: 0 });

      expect(entries.filter((e) => e.level === 'error')).toEqual([
        {
          level: 'error',
          msg: 'video usage not read',
          meta: { host: 'cloudflare', day: '2026-12-23', error: 'provider down' },
        },
      ]);
      expect(reports()).toEqual([
        reported('org_1', 'cloudflare', UNREAD, false),
        reported('org_2', 'cloudflare', UNREAD, false),
      ]);
    });

    it('a host whose usage fails leaves the figures of another host alone', async () => {
      const { repo } = fakeRepo();
      vi.mocked(repo.videoUsageByOrg).mockImplementation(async () => [sums('org_1')]);
      const { uow, appended } = fakeUow(repo);
      const { logger, entries } = createCapturingLogger();
      const provider = { deliveredSeconds: 600, storedSeconds: null, storedBytes: null };
      const down = vi.fn(async () => {
        throw new Error('provider down');
      });
      const { svc } = service({
        repo,
        uow,
        hosts: [
          { ...cloudflareHost(), usage: down },
          { ...cloudflareHost(), id: 'mux', usage: vi.fn(async () => ({ org_1: provider })) },
        ],
        activeHost: 'cloudflare',
        logger,
      });

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 2, failed: 0 });

      const events = appended.map(({ type, data }) => ({ type, data }));
      expect(events).toHaveLength(2);
      expect(events).toEqual(
        expect.arrayContaining([
          reported('org_1', 'cloudflare', UNREAD, false),
          reported('org_1', 'mux', provider),
        ]),
      );
      expect(entries.filter((e) => e.level === 'error').map((e) => e.meta)).toEqual([
        { host: 'cloudflare', day: '2026-12-23', error: 'provider down' },
      ]);
    });

    it('fills in the days the job missed, back to seven days and to the first day reported', async () => {
      const { svc, repo, usage, reports } = reporting({ cloudflare: ['org_1'] });
      vi.mocked(repo.firstUsageDay).mockResolvedValue('2026-12-01');
      vi.mocked(repo.reportedUsageDays).mockResolvedValue([
        '2026-12-17',
        '2026-12-18',
        '2026-12-20',
        '2026-12-21',
      ]);

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 3, failed: 0 });

      expect(vi.mocked(repo.reportedUsageDays).mock.calls).toContainEqual([
        'cloudflare',
        '2026-12-17',
      ]);
      expect(
        vi
          .mocked(repo.videoUsageByOrg)
          .mock.calls.filter(([host]) => host === 'cloudflare')
          .map(([, day]) => day),
      ).toEqual(['2026-12-19', '2026-12-22', '2026-12-23']);
      expect(usage.mock.calls.map(([{ from }]) => from.toISOString().slice(0, 10))).toEqual([
        '2026-12-19',
        '2026-12-22',
        '2026-12-23',
      ]);
      expect(reports()).toEqual([
        reported('org_1', 'cloudflare', UNREAD, true, '2026-12-19'),
        reported('org_1', 'cloudflare', UNREAD, true, '2026-12-22'),
        reported('org_1', 'cloudflare'),
      ]);
    });

    it('fills in no day before the first day the host reported', async () => {
      const { svc, repo, reports } = reporting({ cloudflare: ['org_1'] });
      vi.mocked(repo.firstUsageDay).mockResolvedValue('2026-12-21');
      vi.mocked(repo.reportedUsageDays).mockResolvedValue(['2026-12-21']);

      await svc.reportVideoUsage(RUN);

      expect(reports().map(({ data }) => (data as { day: string }).day)).toEqual([
        '2026-12-22',
        '2026-12-23',
      ]);
    });

    it('a host that never reported is asked only about the day due', async () => {
      const { svc, repo } = reporting({ cloudflare: ['org_1'] });

      await svc.reportVideoUsage(RUN);

      expect(repo.reportedUsageDays).not.toHaveBeenCalled();
      expect(vi.mocked(repo.videoUsageByOrg).mock.calls.map(([, day]) => day)).toEqual([
        '2026-12-23',
        '2026-12-23',
      ]);
    });

    it('fills in the provider figures of a day whose read failed, with one more event', async () => {
      const { svc, repo, usage, reports } = reporting({});
      const unread: AssetUsageReport = {
        ...sums('org_1'),
        host: 'cloudflare',
        day: '2026-12-22',
        provider: UNREAD,
        providerRead: false,
      };
      const provider = { deliveredSeconds: 600, storedSeconds: 780, storedBytes: null };
      vi.mocked(repo.firstUsageDay).mockResolvedValue('2026-12-20');
      vi.mocked(repo.reportedUsageDays).mockResolvedValue([
        '2026-12-20',
        '2026-12-21',
        '2026-12-22',
      ]);
      vi.mocked(repo.unreadUsage).mockImplementation(async (host, day) =>
        host === 'cloudflare' && day === '2026-12-22' ? [unread] : [],
      );
      usage.mockResolvedValue({ org_1: provider });

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 1, failed: 0 });

      expect(usage.mock.calls).toEqual([
        [
          {
            orgIds: ['org_1'],
            from: new Date('2026-12-22T00:00:00.000Z'),
            to: new Date('2026-12-23T00:00:00.000Z'),
          },
        ],
      ]);
      expect(vi.mocked(repo.markUsageRead).mock.calls).toEqual([
        [{ ...unread, provider, providerRead: true }],
      ]);
      expect(reports()).toEqual([reported('org_1', 'cloudflare', provider, true, '2026-12-22')]);

      vi.mocked(repo.markUsageRead).mockResolvedValue(false);
      await svc.reportVideoUsage(RUN);
      expect(reports()).toHaveLength(1);
    });

    it('a day whose read fails again stays unread and raises no event', async () => {
      const { svc, repo, usage, reports } = reporting({});
      vi.mocked(repo.unreadUsage).mockImplementation(async (host) =>
        host === 'cloudflare'
          ? [
              {
                ...sums('org_1'),
                host,
                day: '2026-12-23',
                provider: UNREAD,
                providerRead: false,
              },
            ]
          : [],
      );
      usage.mockRejectedValue(new Error('provider down'));

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 0, failed: 0 });

      expect(repo.markUsageRead).not.toHaveBeenCalled();
      expect(reports()).toEqual([]);
    });

    it('asks no host without usage for days whose read failed', async () => {
      const { svc, repo } = reporting({});

      await svc.reportVideoUsage(RUN);

      expect(vi.mocked(repo.unreadUsage).mock.calls).toEqual([['cloudflare', '2026-12-23']]);
    });

    it('a retried run emits no second event', async () => {
      const { svc, repo, reports } = reporting();
      vi.mocked(repo.insertUsageReport).mockResolvedValue(false);

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 0, failed: 0 });

      expect(repo.insertUsageReport).toHaveBeenCalledTimes(2);
      expect(reports()).toEqual([]);
    });

    it('an org whose report cannot be saved is logged and the rest go on', async () => {
      const { svc, repo, reports, entries } = reporting();
      vi.mocked(repo.insertUsageReport).mockRejectedValueOnce(new Error('connection terminated'));

      expect(await svc.reportVideoUsage(RUN)).toEqual({ reported: 1, failed: 1 });

      expect(reports()).toEqual([reported('org_2', 'cloudflare')]);
      expect(entries.filter((e) => e.level === 'error')).toEqual([
        {
          level: 'error',
          msg: 'video usage not saved',
          meta: {
            orgId: 'org_1',
            host: 'cloudflare',
            day: '2026-12-23',
            error: 'connection terminated',
          },
        },
      ]);
      expect(entries.filter((e) => e.level === 'info').map((e) => e.meta)).toEqual([
        { day: '2026-12-23', reported: 1, failed: 1 },
      ]);
    });

    it('the row and the event are saved together', async () => {
      const { repo } = fakeRepo();
      vi.mocked(repo.videoUsageByOrg).mockImplementation(async (host) =>
        host === 'cloudflare' ? [sums('org_1'), sums('org_2')] : [],
      );
      const transactions: string[][] = [];
      const uow: AssetsUnitOfWork = {
        async run(fn) {
          const steps: string[] = [];
          transactions.push(steps);
          return fn({
            assets: {
              ...repo,
              insertUsageReport: async ({ orgId }) => {
                steps.push(`row ${orgId}`);
                return true;
              },
            },
            outbox: {
              append: async (events) => {
                steps.push(...events.map(({ type, orgId }) => `${type} ${orgId}`));
              },
            },
          });
        },
      };
      const { svc } = service({
        repo,
        uow,
        hosts: [cloudflareHost()],
        activeHost: 'cloudflare',
      });

      await svc.reportVideoUsage(RUN);

      expect(transactions).toEqual([
        ['row org_1', 'asset.usage.reported org_1'],
        ['row org_2', 'asset.usage.reported org_2'],
      ]);
      expect(repo.insertUsageReport).not.toHaveBeenCalled();
    });
  });
});
