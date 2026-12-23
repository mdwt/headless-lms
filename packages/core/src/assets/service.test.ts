import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { createFileUrls } from './file-urls.js';
import { AssetsServiceImpl, kindOf } from './service.js';
import type { AssetsRepository, AssetsUnitOfWork } from './ports.js';
import type { Asset } from './model.js';
import {
  VideoUploadRefusedError,
  type NewDomainEvent,
  type ObjectStorage,
  type OutboxAppender,
  type VideoHost,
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
import type { AssetUse, ContentType } from '../types/index.js';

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

function fakeStorage(
  stat: { size: number; contentType: string } = { size: 42, contentType: 'video/mp4' },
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
    list: vi.fn(async () => []),
    copy: vi.fn(async () => {}),
    publish: vi.fn(async () => {}),
    publicUrl: (key: string) => `https://cdn.test/${key}`,
    remove: vi.fn(async () => {}),
  };
  return storage;
}

function storageHost(storage: ObjectStorage) {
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
    uploaded: vi.fn(async () => ({ state: 'awaiting-upload' as const })),
    status: vi.fn(async () => ({ state: 'awaiting-upload' as const })),
    playback: vi.fn(async () => ({ url: 'https://storage/play', delivery: 'file' as const })),
    download: vi.fn(async () => 'https://storage/download'),
    remove: vi.fn(async (key: string) => storage.remove(key)),
  } satisfies VideoHost;
}

function onStorageHost(storage: ObjectStorage) {
  return { storage, hosts: [storageHost(storage)], activeHost: 'storage' };
}

function fakeRepo(referenced: Set<string> = new Set()) {
  const assets: Asset[] = [];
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
      if (i < 0) {
        return false;
      }
      assets.splice(i, 1);
      return true;
    },
    async listMemberUploadsBefore(_orgId, before) {
      return assets.filter((a) => a.source === 'member' && a.createdAt < before);
    },
    async heldKeys(_orgId, keys) {
      return keys.filter((key) => assets.some((a) => a.key === key));
    },
    async hostCounts() {
      const counts = new Map<string, number>();
      for (const { host } of assets) {
        counts.set(host, (counts.get(host) ?? 0) + 1);
      }
      return [...counts].map(([host, count]) => ({ host, count }));
    },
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
      'asset confirmed',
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

  it('answers which ids are ready library assets of the org, in the order asked', async () => {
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
      { id: second.asset.id, contentId: null, kind: 'image', downloadable: true },
      { id: first.asset.id, contentId: null, kind: 'image', downloadable: true },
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
    const storage = fakeStorage({ size: 10, contentType: 'image/png, image/png' });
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
});
