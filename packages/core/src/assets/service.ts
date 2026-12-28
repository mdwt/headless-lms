import { genId } from '../shared/id.js';
import {
  VideoUploadRefusedError,
  type Logger,
  type ObjectStorage,
  type Scheduler,
  type UploadInstruction,
  type VideoHost,
  type VideoHostCheck,
  type VideoNotificationRequest,
  type VideoStatus,
  type VideoUploadInput,
  type VideoUploadPlan,
  type VideoUsage,
} from '../shared/ports.js';
import { PUBLIC_PREFIX } from '../types/index.js';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  UnavailableError,
} from '../shared/errors.js';
import type { Actor } from '../shared/actor.js';
import type { AssetSource, AssetUse, ContentType } from '../types/index.js';
import { ITEM_WRITE_PERMISSION } from './item-permissions.js';
import type { Asset, AssetKind, AssetUsageReport, RequestUploadInput } from './model.js';
import type {
  AssetUsageReader,
  AssetUseReader,
  AssetsRepository,
  AssetsService,
  AssetsUnitOfWork,
  ContentTypeReader,
  LibraryAsset,
  LibraryVideo,
  MemberUpload,
  OrgVideoUsage,
  PendingUpload,
  ReadyFile,
} from './ports.js';
import { STORAGE_HOST, publicImageKey, publicImagePrefix } from './file-urls.js';
import { describeError, noopLogger } from '../shared/logger.js';
import { assetEvents } from './events.js';
import { IMAGE_SIGNATURE_BYTES, matchesImageType } from './image-signature.js';
import { answerInRange, usageInRange } from './host-answers.js';
import { VIDEOS_REMOVE_JOB } from './jobs.js';
import { inUseMessage } from './uses.js';

const UNATTACHED_UPLOAD_GRACE_MS = 60 * 60 * 1000;

const MINUTE_MS = 60_000;
const LATE_UPLOAD_GRACE_MS = 24 * 60 * MINUTE_MS;
const DUE_VIDEOS_PER_HOST = 100;
const REFRESHES_IN_FLIGHT = 5;
const REFRESH_BUDGET_MS = 40_000;

const VIDEOS_PER_REMOVAL = 200;
const REMOVALS_IN_FLIGHT = 5;
const REMOVAL_DELAY_MS = 10_000;

const DAY_MS = 24 * 60 * MINUTE_MS;
const USAGE_DAY_GRACE_MS = DAY_MS / 2;
const USAGE_LOOKBACK_DAYS = 7;
const GOLDEN_RATIO = 0.6180339887498949;

export const MEMBER_IMAGE_TYPE = /^image\/(png|jpeg|gif|webp|avif)$/i;

export function isMemberImageType(contentType: string): boolean {
  return MEMBER_IMAGE_TYPE.test(contentType.trim());
}

export function singleContentType(value: string): string | null {
  const types = [
    ...new Set(
      value
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .filter((part) => part.length > 0),
    ),
  ];
  return types.length === 1 ? (types[0] ?? null) : null;
}

export function memberKindOf(contentType: string): AssetKind {
  if (isMemberImageType(contentType)) {
    return 'image';
  }
  const kind = kindOf(contentType);
  return kind === 'image' ? 'document' : kind;
}

export function kindOf(contentType: string): AssetKind {
  const type = contentType.trim().toLowerCase();
  if (type.startsWith('image/')) {
    return 'image';
  }
  if (type.startsWith('video/')) {
    return 'video';
  }
  if (type.startsWith('audio/')) {
    return 'audio';
  }
  return 'document';
}

function orgPrefix(orgId: string): string {
  return `org/${orgId}/`;
}

function sanitizeFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? 'file';
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file';
}

function storedKey(orgId: string, folder: string, id: string, filename: string): string {
  return `${orgPrefix(orgId)}${folder}/${id}/${sanitizeFilename(filename)}`;
}

function finalMemberKey(orgId: string, asset: Asset): string {
  return `${orgPrefix(orgId)}${asset.kind}/${asset.id}/${sanitizeFilename(asset.filename)}`;
}

function graceCutoff(now: Date): Date {
  return new Date(now.getTime() - UNATTACHED_UPLOAD_GRACE_MS);
}

function uncheckedOf(checked: unknown): string[] {
  const reasons = (checked as Partial<VideoHostCheck> | null | undefined)?.unchecked;
  return Array.isArray(reasons) ? reasons.filter((reason) => typeof reason === 'string') : [];
}

function isLibraryVideo(asset: Pick<Asset, 'kind' | 'source'>): boolean {
  return asset.source === 'library' && asset.kind === 'video';
}

function uploadGivenUp(asset: Asset, at: Date): boolean {
  return (
    asset.status === 'pending' &&
    asset.host !== STORAGE_HOST &&
    asset.uploadExpiresAt !== null &&
    asset.uploadExpiresAt.getTime() + LATE_UPLOAD_GRACE_MS <= at.getTime()
  );
}

function startOfMinute(at: Date): Date {
  return new Date(Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS);
}

function usageDay(now: Date): UsageDay {
  const due = now.getTime() - USAGE_DAY_GRACE_MS;
  const to = new Date(Math.floor(due / DAY_MS) * DAY_MS);
  const from = new Date(to.getTime() - DAY_MS);
  return { day: from.toISOString().slice(0, 10), from, to };
}

function usageDays(now: Date, firstDay: string | null): UsageDay[] {
  const due = usageDay(now);
  const days = [due];
  for (let back = 1; firstDay !== null && back < USAGE_LOOKBACK_DAYS; back++) {
    const from = new Date(due.from.getTime() - back * DAY_MS);
    const day = from.toISOString().slice(0, 10);
    if (day < firstDay) {
      break;
    }
    days.unshift({ day, from, to: new Date(from.getTime() + DAY_MS) });
  }
  return days;
}

export function firstOfDay(count: number, from: Date): number {
  return Math.floor((((from.getTime() / DAY_MS) * GOLDEN_RATIO) % 1) * count);
}

function orderOfDay(orgs: OrgVideoUsage[], from: Date): OrgVideoUsage[] {
  const first = firstOfDay(orgs.length, from);
  return [...orgs.slice(first), ...orgs.slice(0, first)];
}

function savedAsFile(type: ContentType | null): boolean {
  return type === 'download' || type === 'event';
}

function pendingUpload(asset: Asset, upload: UploadInstruction): PendingUpload {
  const { url, ...instruction } = upload;
  return instruction.protocol === 'put'
    ? { asset, uploadUrl: url, ...instruction, method: 'PUT' }
    : { asset, uploadUrl: url, ...instruction };
}

type UsageDay = { day: string; from: Date; to: Date };

type UsageOutcome = 'reported' | 'already-reported' | 'failed';

type Refresh = { asset: Asset | null } | { asset: Asset; error: unknown };

export type AssetsServiceParams = {
  storage: ObjectStorage;
  hosts: VideoHost[];
  activeHost: string;
  repo: AssetsRepository;
  uow: AssetsUnitOfWork;
  content: () => ContentTypeReader;
  usage: () => AssetUsageReader[];
  uses: () => AssetUseReader;
  scheduler: Pick<Scheduler, 'at'>;
  memberImageMaxBytes: number;
  memberFileMaxBytes: number;
  /** Lifetime of a file link, seconds, from when the read signs it. */
  logger?: Logger;
};

export class AssetsServiceImpl implements AssetsService {
  private readonly storage: ObjectStorage;
  private readonly hosts: ReadonlyMap<string, VideoHost>;
  private readonly activeHost: string;
  private readonly repo: AssetsRepository;
  private readonly uow: AssetsUnitOfWork;
  private readonly content: () => ContentTypeReader;
  private readonly usage: () => AssetUsageReader[];
  private readonly uses: () => AssetUseReader;
  private readonly scheduler: Pick<Scheduler, 'at'>;
  private readonly memberImageMaxBytes: number;
  private readonly memberFileMaxBytes: number;
  private readonly logger: Logger;

  constructor(params: AssetsServiceParams) {
    if (!Number.isSafeInteger(params.memberImageMaxBytes) || params.memberImageMaxBytes <= 0) {
      throw new Error(
        `invalid memberImageMaxBytes "${params.memberImageMaxBytes}" (expected a positive integer)`,
      );
    }
    if (!Number.isSafeInteger(params.memberFileMaxBytes) || params.memberFileMaxBytes <= 0) {
      throw new Error(
        `invalid memberFileMaxBytes "${params.memberFileMaxBytes}" (expected a positive integer)`,
      );
    }
    const hosts = new Map<string, VideoHost>();
    for (const host of params.hosts) {
      if (hosts.has(host.id)) {
        throw new Error(`two video hosts share the id "${host.id}"`);
      }
      hosts.set(host.id, host);
    }
    if (!hosts.has(params.activeHost)) {
      throw new Error(`the active video host "${params.activeHost}" is not wired`);
    }
    this.storage = params.storage;
    this.hosts = hosts;
    this.activeHost = params.activeHost;
    this.repo = params.repo;
    this.uow = params.uow;
    this.content = params.content;
    this.usage = params.usage;
    this.uses = params.uses;
    this.scheduler = params.scheduler;
    this.memberImageMaxBytes = params.memberImageMaxBytes;
    this.memberFileMaxBytes = params.memberFileMaxBytes;
    this.logger = params.logger ?? noopLogger;
  }

  async requestUpload(input: RequestUploadInput, actor: Actor): Promise<PendingUpload> {
    const orgId = actor.orgId;
    if (input.source === 'member') {
      if (input.contentId !== undefined) {
        throw new InvalidInputError('A member upload is not for a content item');
      }
      return this.createUpload(orgId, {
        filename: input.filename,
        contentType: input.contentType,
        source: 'member',
        uploadedBy: actor.id,
        contentId: null,
      });
    }
    let type: ContentType | null = null;
    if (input.contentId === undefined) {
      actor.permissions.require('media:write');
    } else {
      type = await this.content().contentTypeOf(orgId, input.contentId);
      if (!type) {
        throw new NotFoundError('Content item', input.contentId);
      }
      if (
        !actor.permissions.has('media:write') &&
        !actor.permissions.has(ITEM_WRITE_PERMISSION[type], input.contentId)
      ) {
        this.logger.warn('asset upload refused', {
          orgId,
          orgUserId: actor.id,
          contentId: input.contentId,
        });
        throw new ForbiddenError(`You need media:write or ${ITEM_WRITE_PERMISSION[type]}`);
      }
    }
    return this.createUpload(orgId, {
      filename: input.filename,
      contentType: input.contentType,
      source: 'library',
      uploadedBy: actor.id,
      contentId: input.contentId ?? null,
      size: input.size,
      videoHost: input.asFile || savedAsFile(type) ? STORAGE_HOST : this.activeHost,
    });
  }

  private async createUpload(
    orgId: string,
    input: {
      filename: string;
      contentType: string;
      source: AssetSource;
      uploadedBy: string;
      contentId: string | null;
      size?: number;
      videoHost?: string;
    },
  ): Promise<PendingUpload> {
    const contentType = singleContentType(input.contentType);
    if (!contentType) {
      throw new InvalidInputError('Send one content type');
    }
    const id = genId('asset');
    const kind = input.source === 'member' ? memberKindOf(contentType) : kindOf(contentType);
    const folder = input.source === 'member' ? 'uploads' : kind;
    const key = storedKey(orgId, folder, id, input.filename);
    const video =
      input.videoHost !== undefined && isLibraryVideo({ kind, source: input.source })
        ? { host: input.videoHost, size: input.size ?? 0 }
        : null;
    if (video && video.size <= 0) {
      throw new InvalidInputError('Send the size of the video in bytes');
    }
    const plan = video
      ? await this.planVideo(video.host, {
          orgId,
          assetId: id,
          filename: input.filename,
          contentType,
          size: video.size,
          storageKey: key,
        })
      : await this.planObject(key, contentType);
    const now = new Date();
    const registered: Asset = {
      orgId,
      id,
      key: plan.key,
      kind,
      source: input.source,
      filename: input.filename,
      contentType,
      size: video?.size ?? 0,
      status: 'pending',
      uploadedBy: input.uploadedBy,
      contentId: input.contentId,
      host: video?.host ?? STORAGE_HOST,
      durationSeconds: null,
      failureReason: null,
      processingPercent: null,
      uploadExpiresAt: video ? new Date(now.getTime() + plan.upload.expiresInSeconds * 1000) : null,
      checkedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    let asset: Asset;
    try {
      asset = await this.uow.run(async ({ assets, outbox }) => {
        const asset = await assets.insert(orgId, registered);
        await outbox.append([assetEvents.assetCreated.make({ orgId, data: asset })]);
        return asset;
      });
    } catch (err) {
      if (video) {
        await this.removeVideo(registered);
      }
      throw err;
    }
    this.logger.info('asset upload requested', {
      orgId,
      assetId: id,
      kind,
      source: input.source,
      contentId: input.contentId,
      host: asset.host,
    });
    return pendingUpload(asset, plan.upload);
  }

  private async planObject(key: string, contentType: string): Promise<VideoUploadPlan> {
    const { url, headers, expiresInSeconds } = await this.storage.presignUpload({
      key,
      contentType,
    });
    return { key, upload: { protocol: 'put', url, headers, expiresInSeconds } };
  }

  private async planVideo(hostId: string, input: VideoUploadInput): Promise<VideoUploadPlan> {
    const host = this.hosts.get(hostId);
    if (!host) {
      throw new Error(`the video host "${hostId}" is not wired`);
    }
    try {
      return await host.createUpload(input);
    } catch (err) {
      const { orgId, assetId } = input;
      if (err instanceof VideoUploadRefusedError) {
        this.logger.info('video upload refused', {
          orgId,
          assetId,
          host: hostId,
          reason: err.message,
        });
        throw new InvalidInputError(err.message);
      }
      this.logger.error('video upload not created', {
        orgId,
        assetId,
        host: hostId,
        error: describeError(err),
      });
      throw new UnavailableError('The video host did not take the upload. Try again later.');
    }
  }

  async confirm(id: string, actor: Actor): Promise<Asset> {
    const orgId = actor.orgId;
    const asset = await this.repo.findById(orgId, id);
    if (!asset) {
      throw new NotFoundError('Asset', id);
    }
    if (asset.source !== 'member') {
      await this.requireReach(asset, actor);
    } else if (asset.uploadedBy !== actor.id) {
      this.logger.debug('upload confirm refused', { orgId, assetId: id, orgUserId: actor.id });
      if (actor.permissions.has('media:read')) {
        throw new ForbiddenError('Only the uploader can finalize a member upload');
      }
      throw new NotFoundError('Asset', id);
    }
    const confirmed = isLibraryVideo(asset)
      ? await this.confirmVideo(asset)
      : await this.finalize(orgId, asset);
    if (!confirmed) {
      throw new NotFoundError('Asset', id);
    }
    return confirmed;
  }

  private async confirmVideo(asset: Asset): Promise<Asset | null> {
    if (asset.host !== STORAGE_HOST) {
      return (await this.refreshLogged(asset, new Date())).asset;
    }
    const refresh = await this.refresh(asset, new Date());
    if ('error' in refresh) {
      throw refresh.error;
    }
    return refresh.asset;
  }

  async ownsUpload(orgId: string, assetId: string, orgUserId: string): Promise<boolean> {
    const asset = await this.repo.findById(orgId, assetId);
    return (
      asset !== null &&
      asset.source === 'member' &&
      asset.status === 'ready' &&
      asset.uploadedBy === orgUserId
    );
  }

  async memberUploads(orgId: string, assetIds: string[]): Promise<MemberUpload[]> {
    const ready = await this.readyAmong(orgId, assetIds);
    return ready
      .filter((asset) => asset.source === 'member')
      .map((asset) => ({
        id: asset.id,
        kind: asset.kind,
        filename: asset.filename,
        contentType: asset.contentType,
        size: asset.size,
      }));
  }

  async ownsImage(orgId: string, assetId: string, orgUserId: string): Promise<boolean> {
    const asset = await this.repo.findById(orgId, assetId);
    return (
      asset !== null &&
      asset.source === 'member' &&
      asset.kind === 'image' &&
      asset.status === 'ready' &&
      asset.uploadedBy === orgUserId
    );
  }

  async libraryAssetsFor(orgId: string, assetIds: string[]): Promise<LibraryAsset[]> {
    if (assetIds.length === 0) {
      return [];
    }
    const rows = await this.repo.findByIds(orgId, [...new Set(assetIds)]);
    const library = new Map(
      rows
        .filter((a) => a.source === 'library')
        .map((a) => [
          a.id,
          {
            id: a.id,
            contentId: a.contentId,
            kind: a.kind,
            status: a.status,
            downloadable: this.downloadable(a),
          },
        ]),
    );
    return assetIds.flatMap((id) => library.get(id) ?? []);
  }

  private downloadable(asset: Asset): boolean {
    return !isLibraryVideo(asset) || this.hosts.get(asset.host)?.download !== undefined;
  }

  libraryVideos(orgId: string): Promise<LibraryVideo[]> {
    return this.repo.libraryVideos(orgId);
  }

  async scheduleVideoRemoval(orgId: string, videos: readonly LibraryVideo[]): Promise<void> {
    const left: LibraryVideo[] = [];
    let error: unknown;
    for (let first = 0; first < videos.length; first += VIDEOS_PER_REMOVAL) {
      const chunk = videos
        .slice(first, first + VIDEOS_PER_REMOVAL)
        .map(({ host, key }) => ({ host, key }));
      this.logger.info('videos of a deleted organization to remove at their hosts', {
        orgId,
        videos: chunk,
      });
      try {
        await this.scheduler.at(
          VIDEOS_REMOVE_JOB,
          new Date(Date.now() + REMOVAL_DELAY_MS),
          `${orgId}:${first / VIDEOS_PER_REMOVAL}`,
          { orgId, videos: chunk },
        );
      } catch (err) {
        left.push(...chunk);
        error = err;
      }
    }
    if (left.length > 0) {
      this.logger.error('videos left at their hosts — their removal could not be scheduled', {
        orgId,
        videos: left,
        error: describeError(error),
      });
    }
  }

  async removeVideos(
    orgId: string,
    videos: readonly LibraryVideo[],
  ): Promise<{ removed: number; failed: number }> {
    let started = 0;
    let removed = 0;
    let failed = 0;
    const work = async () => {
      while (started < videos.length) {
        const { host, key } = videos[started++]!;
        const outcome = await this.removeAtHost({ orgId, host, key });
        removed += outcome === 'removed' ? 1 : 0;
        failed += outcome === 'failed' ? 1 : 0;
      }
    };
    await Promise.all(Array.from({ length: REMOVALS_IN_FLIGHT }, work));
    this.logger.info('videos removed at their hosts', {
      orgId,
      videos,
      removed,
      failed,
    });
    return { removed, failed };
  }

  async auditVideoHosts(): Promise<void> {
    for (const { host, count } of await this.repo.hostCounts()) {
      if (!this.hosts.has(host)) {
        this.logger.error('assets on a video host that is not wired', { host, count });
      }
    }
    await Promise.all([...this.hosts.values()].map((host) => this.checkHost(host)));
  }

  private async checkHost(host: VideoHost): Promise<void> {
    let checked: unknown;
    try {
      checked = await host.check?.();
    } catch (err) {
      throw new Error(`the video host "${host.id}" failed its check: ${describeError(err)}`, {
        cause: err,
      });
    }
    for (const reason of uncheckedOf(checked)) {
      this.logger.warn('video host not fully checked', { host: host.id, reason });
    }
  }

  async refreshVideo(orgId: string, assetId: string, hostId?: string): Promise<Asset | null> {
    const asset = await this.repo.findById(orgId, assetId);
    if (!asset || (hostId !== undefined && asset.host !== hostId)) {
      return asset;
    }
    return (await this.refreshLogged(asset, new Date())).asset;
  }

  async videoNotification(hostId: string, request: VideoNotificationRequest): Promise<void> {
    const host = this.hosts.get(hostId);
    if (!host?.notification) {
      throw new NotFoundError('Video host', hostId);
    }
    const named = await host.notification(request);
    if (!named) {
      return;
    }
    const asset =
      'key' in named
        ? await this.repo.findByHostKey(hostId, named.key)
        : await this.repo.findById(named.orgId, named.assetId);
    if (!asset || asset.host !== hostId) {
      return;
    }
    const refresh = await this.refresh(asset, new Date(), true);
    if ('error' in refresh) {
      throw refresh.error;
    }
  }

  async refreshDueVideos(now: Date): Promise<{ refreshed: number; failed: number }> {
    const deadline = Date.now() + REFRESH_BUDGET_MS;
    const at = startOfMinute(now);
    const found = await this.repo.dueVideos(at, DUE_VIDEOS_PER_HOST, STORAGE_HOST);
    const due = found.filter(({ host }) => this.hosts.has(host));
    this.logUnwired(found.map(({ host }) => host));
    if (due.length === 0) {
      return { refreshed: 0, failed: 0 };
    }
    let started = 0;
    let failed = 0;
    const work = async () => {
      while (started < due.length && Date.now() < deadline) {
        const { orgId, id } = due[started++]!;
        if (!(await this.refreshDue(orgId, id, at))) {
          failed += 1;
        }
      }
    };
    await Promise.all(Array.from({ length: REFRESHES_IN_FLIGHT }, work));
    const refreshed = started - failed;
    this.logger.info('due videos refreshed', { refreshed, failed, left: due.length - started });
    return { refreshed, failed };
  }

  private logUnwired(hosts: string[]): void {
    const skipped = new Map<string, number>();
    for (const host of hosts) {
      if (!this.hosts.has(host)) {
        skipped.set(host, (skipped.get(host) ?? 0) + 1);
      }
    }
    for (const [host, count] of skipped) {
      this.logger.error('due videos on a video host that is not wired', { host, skipped: count });
    }
  }

  private async refreshDue(orgId: string, assetId: string, at: Date): Promise<boolean> {
    try {
      const asset = await this.repo.findById(orgId, assetId);
      return !asset || !('error' in (await this.refreshLogged(asset, at)));
    } catch (err) {
      this.logger.error('due video not refreshed', { orgId, assetId, error: describeError(err) });
      return false;
    }
  }

  private async refreshLogged(asset: Asset, at: Date): Promise<Refresh> {
    const refresh = await this.refresh(asset, at);
    if ('error' in refresh) {
      this.logger.error('video not refreshed', {
        orgId: asset.orgId,
        assetId: asset.id,
        host: asset.host,
        error: describeError(refresh.error),
      });
    }
    return refresh;
  }

  private async refresh(asset: Asset, at: Date, notified = false): Promise<Refresh> {
    const { orgId, id: assetId, key, status } = asset;
    if (!isLibraryVideo(asset) || status === 'failed' || (status === 'ready' && !notified)) {
      return { asset };
    }
    const host = this.hosts.get(asset.host);
    if (!host) {
      return { asset, error: new Error(`the video host "${asset.host}" is not wired`) };
    }
    await this.uow.run(({ assets }) => assets.markChecked(orgId, assetId, at));
    const checked: Asset = { ...asset, checkedAt: at };
    const video = { orgId, assetId, key };
    let answer: VideoStatus;
    try {
      answer = answerInRange(
        await (status === 'pending' ? host.uploaded(video) : host.status(video)),
      );
    } catch (error) {
      return { asset: checked, error };
    }
    const applied = await this.applyAnswer(checked, answer, at);
    if (!applied) {
      const answered = 'key' in answer ? answer.key : undefined;
      await this.removeVideo({ ...asset, key: answered ?? key });
    }
    return { asset: applied };
  }

  private async applyAnswer(asset: Asset, answer: VideoStatus, at: Date): Promise<Asset | null> {
    const { orgId, id: assetId } = asset;
    if (asset.status === 'ready' && !(answer.state === 'failed' && answer.stage === 'missing')) {
      return asset;
    }
    switch (answer.state) {
      case 'awaiting-upload':
        return uploadGivenUp(asset, at) ? this.expireUpload(asset) : asset;
      case 'processing':
        return asset.status === 'pending'
          ? this.startProcessing(asset, answer)
          : this.progress(asset, answer);
      case 'ready': {
        const ready = await this.uow.run(async ({ assets, outbox }) => {
          const ready = await assets.markVideoReady(orgId, assetId, {
            key: answer.key ?? asset.key,
            size: answer.size ?? asset.size,
            contentType: singleContentType(answer.contentType ?? '') ?? asset.contentType,
            durationSeconds: answer.durationSeconds,
          });
          if (ready) {
            await outbox.append([assetEvents.assetReady.make({ orgId, data: ready })]);
          }
          return ready;
        });
        return this.moved(asset, ready);
      }
      case 'failed':
        return this.failVideo(asset, answer);
    }
  }

  private async startProcessing(
    asset: Asset,
    answer: { key?: string; percent?: number },
  ): Promise<Asset | null> {
    const { orgId, id: assetId } = asset;
    const processing = await this.uow.run(async ({ assets, outbox }) => {
      const processing = await assets.startProcessing(orgId, assetId, {
        key: answer.key ?? asset.key,
        percent: answer.percent ?? null,
      });
      if (processing) {
        await outbox.append([assetEvents.assetProcessing.make({ orgId, data: processing })]);
      }
      return processing;
    });
    return this.moved(asset, processing);
  }

  private async progress(
    asset: Asset,
    { key, percent }: { key?: string; percent?: number },
  ): Promise<Asset | null> {
    const { orgId, id: assetId, processingPercent } = asset;
    const replaced = key !== undefined && key !== asset.key;
    const raised =
      percent !== undefined && (processingPercent === null || percent > processingPercent);
    if (!replaced && !raised) {
      return asset;
    }
    await this.uow.run(async ({ assets, outbox }) => {
      if (replaced) {
        await assets.replaceKey(orgId, assetId, key);
      }
      const progressed = raised ? await assets.raisePercent(orgId, assetId, percent) : null;
      if (progressed && raised) {
        await outbox.append([
          assetEvents.assetProcessingProgressed.make({ orgId, data: { ...progressed, percent } }),
        ]);
      }
    });
    return this.repo.findById(orgId, assetId);
  }

  private async expireUpload(asset: Asset): Promise<Asset | null> {
    const { orgId, id: assetId } = asset;
    const expired = await this.uow.run(async ({ assets, outbox }) => {
      const expired = await assets.expireUpload(orgId, assetId, 'The upload link ran out');
      if (expired) {
        await outbox.append([
          assetEvents.assetFailed.make({
            orgId,
            data: { ...expired, stage: 'upload', code: null },
          }),
        ]);
      }
      return expired;
    });
    return this.moved(asset, expired);
  }

  private async failVideo(
    asset: Asset,
    failure: { stage: 'upload' | 'processing' | 'missing'; reason: string; code?: string },
  ): Promise<Asset | null> {
    const { orgId, id: assetId } = asset;
    const { stage, reason, code = null } = failure;
    const failed = await this.uow.run(async ({ assets, outbox }) => {
      const failed = await assets.markFailed(orgId, assetId, reason, stage === 'missing');
      if (failed) {
        await outbox.append([
          assetEvents.assetFailed.make({ orgId, data: { ...failed, stage, code } }),
        ]);
      }
      return failed;
    });
    return this.moved(asset, failed);
  }

  private async moved(asset: Asset, saved: Asset | null): Promise<Asset | null> {
    const { orgId, id: assetId, host } = asset;
    if (!saved) {
      return this.repo.findById(orgId, assetId);
    }
    this.logger.info(`video ${saved.status}`, {
      orgId,
      assetId,
      host,
      ...(saved.failureReason !== null && { reason: saved.failureReason }),
    });
    return saved;
  }

  async reportVideoUsage(now: Date): Promise<{ reported: number; failed: number }> {
    const due = usageDay(now);
    const saved = await Promise.all(
      [...this.hosts.values()].map(async (host) =>
        this.reportHostDays(host, due, usageDays(now, await this.repo.firstUsageDay(host.id))),
      ),
    );
    const outcomes = saved.flat();
    if (outcomes.length === 0) {
      return { reported: 0, failed: 0 };
    }
    const reported = outcomes.filter((outcome) => outcome === 'reported').length;
    const failed = outcomes.filter((outcome) => outcome === 'failed').length;
    this.logger.info('video usage reported', { day: due.day, reported, failed });
    return { reported, failed };
  }

  private async reportHostDays(
    host: VideoHost,
    due: UsageDay,
    days: UsageDay[],
  ): Promise<UsageOutcome[]> {
    const earlier = days.filter(({ day }) => day !== due.day);
    const reported = new Set(
      earlier.length > 0 ? await this.repo.reportedUsageDays(host.id, earlier[0]!.day) : [],
    );
    const outcomes: UsageOutcome[] = [];
    for (const period of days) {
      const isMissed = period.day === due.day || !reported.has(period.day);
      const orgs = isMissed
        ? orderOfDay(await this.repo.videoUsageByOrg(host.id, period.day), period.from)
        : [];
      const unread = host.usage ? await this.repo.unreadUsage(host.id, period.day) : [];
      if (orgs.length > 0 || unread.length > 0) {
        outcomes.push(...(await this.reportHostUsage(host, orgs, unread, period)));
      }
    }
    return outcomes;
  }

  private async reportHostUsage(
    host: VideoHost,
    orgs: OrgVideoUsage[],
    unread: AssetUsageReport[],
    period: UsageDay,
  ): Promise<UsageOutcome[]> {
    const orgIds = [...orgs, ...unread].map(({ orgId }) => orgId);
    const { usage, read } = await this.providerUsage(host, orgIds, period);
    const outcomes: UsageOutcome[] = [];
    for (const org of orgs) {
      outcomes.push(
        await this.saveUsage({
          ...org,
          host: host.id,
          day: period.day,
          provider: usageInRange(usage[org.orgId]),
          providerRead: read,
        }),
      );
    }
    if (read) {
      for (const report of unread) {
        outcomes.push(
          await this.fillUsage({
            ...report,
            provider: usageInRange(usage[report.orgId]),
            providerRead: true,
          }),
        );
      }
    }
    return outcomes;
  }

  private async providerUsage(
    host: VideoHost,
    orgIds: string[],
    { day, from, to }: UsageDay,
  ): Promise<{ usage: Record<string, VideoUsage>; read: boolean }> {
    if (!host.usage) {
      return { usage: {}, read: true };
    }
    try {
      return { usage: await host.usage({ orgIds, from, to }), read: true };
    } catch (err) {
      this.logger.error('video usage not read', { host: host.id, day, error: describeError(err) });
      return { usage: {}, read: false };
    }
  }

  private async saveUsage(report: AssetUsageReport): Promise<UsageOutcome> {
    return this.storeUsage(report, (assets) => assets.insertUsageReport(report));
  }

  private async fillUsage(report: AssetUsageReport): Promise<UsageOutcome> {
    return this.storeUsage(report, (assets) => assets.markUsageRead(report));
  }

  private async storeUsage(
    report: AssetUsageReport,
    store: (assets: AssetsRepository) => Promise<boolean>,
  ): Promise<UsageOutcome> {
    const { orgId, host, day } = report;
    try {
      return await this.uow.run(async ({ assets, outbox }) => {
        if (!(await store(assets))) {
          return 'already-reported';
        }
        await outbox.append([assetEvents.assetUsageReported.make({ orgId, data: report })]);
        return 'reported';
      });
    } catch (err) {
      this.logger.error('video usage not saved', { orgId, host, day, error: describeError(err) });
      return 'failed';
    }
  }

  async readyFiles(orgId: string, assetIds: readonly string[]): Promise<Record<string, ReadyFile>> {
    const ready = await this.readyAmong(orgId, assetIds);
    return Object.fromEntries(
      ready.map((asset) => [
        asset.id,
        { filename: asset.filename, contentType: asset.contentType, size: asset.size },
      ]),
    );
  }

  async syncPublicImages(
    orgId: string,
    ownerId: string,
    assetIds: readonly string[],
  ): Promise<void> {
    try {
      const wanted = new Map(assetIds.map((id) => [publicImageKey(orgId, ownerId, id), id]));
      const held = await this.storage.list(publicImagePrefix(orgId, ownerId));
      for (const object of held) {
        if (!wanted.has(object.key)) {
          await this.storage.remove(object.key);
        }
      }
      const heldKeys = new Set(held.map((object) => object.key));
      const missing = [...wanted].filter(([key]) => !heldKeys.has(key));
      if (missing.length === 0) {
        return;
      }
      const ready = new Map(
        (
          await this.readyAmong(
            orgId,
            missing.map(([, id]) => id),
          )
        ).map((asset) => [asset.id, asset]),
      );
      for (const [key, assetId] of missing) {
        const asset = ready.get(assetId);
        if (!asset || asset.kind !== 'image') {
          this.logger.warn('public image not published — no ready image', {
            orgId,
            ownerId,
            assetId,
          });
          continue;
        }
        await this.storage.publish({ from: asset.key, to: key });
        this.logger.info('public image published', { orgId, ownerId, assetId });
      }
    } catch (err) {
      this.logger.error('public images not synced', { orgId, ownerId, assetIds, err });
    }
  }

  async remove(id: string, actor: Actor): Promise<void> {
    const orgId = actor.orgId;
    const asset = await this.repo.findById(orgId, id);
    const own = asset !== null && asset.source === 'member' && asset.uploadedBy === actor.id;
    if (!own) {
      actor.permissions.require('media:delete');
    }
    if (!asset) {
      throw new NotFoundError('Asset', id);
    }
    await this.refuseInUse(orgId, asset.id);
    let deleted: Asset | null;
    try {
      deleted = await this.discard(orgId, asset);
    } catch (err) {
      if (err instanceof ConflictError) {
        await this.refuseInUse(orgId, asset.id);
      }
      throw err;
    }
    if (!deleted) {
      throw new NotFoundError('Asset', id);
    }
    this.logger.info('asset removed', { orgId, assetId: id, actorId: actor.id });
  }

  private async refuseInUse(orgId: string, assetId: string): Promise<void> {
    const used = await Promise.all(
      this.usage().map((reader) => reader.assetsInUse(orgId, [assetId])),
    );
    if (used.some((ids) => ids.includes(assetId))) {
      const uses = await this.assetUses(orgId, assetId);
      throw new ConflictError(uses.length > 0 ? inUseMessage(uses) : 'This file is still in use');
    }
  }

  assetUses(orgId: string, assetId: string): Promise<AssetUse[]> {
    return this.uses().assetUses(orgId, assetId);
  }

  private async requireReach(asset: Asset, actor: Actor): Promise<void> {
    if (actor.permissions.has('media:read')) {
      return;
    }
    if (asset.contentId === null) {
      this.logger.warn('asset refused', {
        orgId: actor.orgId,
        assetId: asset.id,
        orgUserId: actor.id,
      });
      throw new ForbiddenError('You need media:read');
    }
    await this.requireItemWrite(actor.orgId, asset.contentId, actor);
  }

  private async requireItemWrite(orgId: string, contentId: string, actor: Actor): Promise<void> {
    const type = await this.content().contentTypeOf(orgId, contentId);
    if (!type || !actor.permissions.has(ITEM_WRITE_PERMISSION[type], contentId)) {
      this.logger.warn('asset refused', { orgId, contentId, orgUserId: actor.id });
      throw new ForbiddenError(
        type ? `You need media:read or ${ITEM_WRITE_PERMISSION[type]}` : 'You need media:read',
      );
    }
  }

  async removeUnattached(orgId: string, now: Date): Promise<number> {
    const stale = await this.unreferencedMemberUploads(orgId, graceCutoff(now));
    let removed = 0;
    let failed = 0;
    for (const asset of stale) {
      try {
        if (await this.discard(orgId, asset)) {
          removed += 1;
        }
      } catch (err) {
        if (!(err instanceof ConflictError)) {
          failed += 1;
          this.logger.error('unattached upload not removed', { orgId, assetId: asset.id, err });
        }
      }
    }
    const orphans = await this.orphanPublicImages(orgId);
    for (const key of orphans) {
      await this.removeObject(orgId, key.split('/').pop() ?? '', key);
    }
    let stray = 0;
    for (const key of await this.strayUploads(orgId, now)) {
      try {
        await this.storage.remove(key);
        stray += 1;
      } catch (err) {
        failed += 1;
        this.logger.warn('stray upload not removed', { orgId, err });
      }
    }
    if (removed > 0 || stray > 0 || orphans.length > 0 || failed > 0) {
      this.logger.info('unattached uploads removed', {
        orgId,
        count: removed,
        stray,
        publicCopies: orphans.length,
        failed,
      });
    }
    return removed + stray + orphans.length;
  }

  private async unreferencedMemberUploads(orgId: string, before: Date): Promise<Asset[]> {
    const uploads = await this.repo.listMemberUploadsBefore(orgId, before);
    if (uploads.length === 0) {
      return [];
    }
    const ids = uploads.map((asset) => asset.id);
    const used = new Set(
      (await Promise.all(this.usage().map((reader) => reader.assetsInUse(orgId, ids)))).flat(),
    );
    return uploads.filter((asset) => !used.has(asset.id));
  }

  private async orphanPublicImages(orgId: string): Promise<string[]> {
    const objects = await this.storage.list(`${PUBLIC_PREFIX}${orgId}/`);
    if (objects.length === 0) {
      return [];
    }
    const assetIdOf = (key: string) => key.split('/').pop() ?? '';
    const live = new Set(
      (
        await this.readyAmong(
          orgId,
          objects.map((o) => assetIdOf(o.key)),
        )
      ).map((a) => a.id),
    );
    return objects.filter((o) => !live.has(assetIdOf(o.key))).map((o) => o.key);
  }

  private async strayUploads(orgId: string, now: Date): Promise<string[]> {
    const cutoff = now.getTime() - this.storage.uploadExpirySeconds * 1000;
    const objects = await this.storage.list(`${orgPrefix(orgId)}uploads/`);
    const old = objects
      .filter((o) => o.lastModified !== undefined && Date.parse(o.lastModified) < cutoff)
      .map((o) => o.key);
    if (old.length === 0) {
      return [];
    }
    const held = new Set(await this.repo.heldKeys(orgId, old));
    return old.filter((key) => !held.has(key));
  }

  private async finalize(orgId: string, asset: Asset): Promise<Asset | null> {
    if (asset.status !== 'pending') {
      return asset;
    }
    if (asset.source === 'member') {
      return this.finalizeMember(orgId, asset);
    }
    const stat = await this.storage.stat(asset.key);
    if (!stat) {
      this.logger.debug('asset not yet uploaded', { orgId, assetId: asset.id });
      return asset;
    }
    const contentType = singleContentType(stat.contentType ?? asset.contentType);
    if (!contentType) {
      const message = 'The uploaded file is not the declared type';
      await this.discard(orgId, asset);
      this.logger.info('upload refused', { orgId, assetId: asset.id, reason: message });
      throw new InvalidInputError(message);
    }
    const ready = await this.markReady(orgId, asset, {
      key: asset.key,
      kind: kindOf(contentType),
      size: stat.size,
      contentType,
    });
    return ready ?? this.repo.findById(orgId, asset.id);
  }

  private async finalizeMember(orgId: string, asset: Asset): Promise<Asset | null> {
    if (!(await this.storage.stat(asset.key))) {
      this.logger.debug('asset not yet uploaded', { orgId, assetId: asset.id });
      return asset;
    }
    const key = finalMemberKey(orgId, asset);
    await this.storage.copy({ from: asset.key, to: key });
    const stat = await this.storage.stat(key);
    if (!stat) {
      throw new Error('copied upload not found');
    }
    const contentType = singleContentType(asset.contentType);
    const stored =
      stat.contentType === undefined ? contentType : singleContentType(stat.contentType);
    const kind = memberKindOf(contentType ?? asset.contentType);
    const limit = kind === 'image' ? this.memberImageMaxBytes : this.memberFileMaxBytes;
    const reason =
      contentType === null || stored !== contentType
        ? 'The uploaded file is not the declared type'
        : stat.size > limit
          ? `This ${kind === 'image' ? 'image' : 'file'} is over the ${sizeLabel(limit)} limit`
          : kind === 'image' &&
              !matchesImageType(
                contentType,
                await this.storage.readStart(key, IMAGE_SIGNATURE_BYTES),
              )
            ? 'The uploaded file is not the declared type'
            : null;
    if (reason || contentType === null) {
      const message = reason ?? 'The uploaded file is not the declared type';
      await this.removeObject(orgId, asset.id, key);
      await this.discard(orgId, asset);
      this.logger.info('member upload refused', { orgId, assetId: asset.id, reason: message });
      throw new InvalidInputError(message);
    }
    const ready = await this.markReady(orgId, asset, { key, kind, size: stat.size, contentType });
    if (!ready) {
      return this.repo.findById(orgId, asset.id);
    }
    await this.removeObject(orgId, asset.id, asset.key);
    return ready;
  }

  private async markReady(
    orgId: string,
    asset: Asset,
    patch: Pick<Asset, 'key' | 'kind' | 'size' | 'contentType'>,
  ): Promise<Asset | null> {
    const updated = await this.uow.run(async ({ assets, outbox }) => {
      const updated = await assets.markReady(orgId, asset.id, patch);
      if (updated) {
        await outbox.append([assetEvents.assetReady.make({ orgId, data: updated })]);
      }
      return updated;
    });
    if (updated) {
      this.logger.info('asset confirmed', { orgId, assetId: asset.id });
    }
    return updated;
  }

  private async readyAmong(orgId: string, assetIds: readonly string[]): Promise<Asset[]> {
    const ids = [...new Set(assetIds)];
    if (ids.length === 0) {
      return [];
    }
    const rows = await this.repo.findByIds(orgId, ids);
    return rows.filter((asset) => asset.orgId === orgId && asset.status === 'ready');
  }

  private async discard(orgId: string, asset: Asset): Promise<Asset | null> {
    const deleted = await this.uow.run(async ({ assets, outbox }) => {
      const deleted = await assets.delete(orgId, asset.id);
      if (deleted) {
        await outbox.append([assetEvents.assetDeleted.make({ orgId, data: deleted })]);
      }
      return deleted;
    });
    if (deleted && isLibraryVideo(deleted)) {
      await this.removeVideo(deleted);
    } else if (deleted) {
      await this.removeObject(orgId, deleted.id, deleted.key);
      await this.removePublicCopies(orgId, deleted.id);
    }
    return deleted;
  }

  private async removeVideo(asset: Asset): Promise<void> {
    const { orgId, id: assetId, host, key } = asset;
    if ((await this.removeAtHost({ orgId, assetId, host, key })) === 'failed') {
      await this.retryVideoRemoval(orgId, assetId, { host, key });
    }
  }

  private async retryVideoRemoval(
    orgId: string,
    assetId: string,
    video: LibraryVideo,
  ): Promise<void> {
    const { host, key } = video;
    try {
      await this.scheduler.at(
        VIDEOS_REMOVE_JOB,
        new Date(Date.now() + REMOVAL_DELAY_MS),
        `${orgId}:${host}:${key}`,
        { orgId, videos: [{ host, key }] },
      );
      this.logger.warn('video removal at its host scheduled to be retried', {
        orgId,
        assetId,
        host,
        key,
      });
    } catch (err) {
      this.logger.error('video left at its host — its removal could not be scheduled', {
        orgId,
        assetId,
        host,
        key,
        error: describeError(err),
      });
    }
  }

  private async removeAtHost(
    video: LibraryVideo & { orgId: string; assetId?: string },
  ): Promise<'removed' | 'left' | 'failed'> {
    const host = this.hosts.get(video.host);
    if (!host) {
      this.logger.warn('video left at a host that is not wired', { ...video });
      return 'left';
    }
    try {
      await host.remove(video.key);
      return 'removed';
    } catch (err) {
      this.logger.error('video not removed at its host', { ...video, error: describeError(err) });
      return 'failed';
    }
  }

  private async removePublicCopies(orgId: string, assetId: string): Promise<void> {
    try {
      const copies = await this.storage.list(`${PUBLIC_PREFIX}${orgId}/`);
      for (const copy of copies.filter((o) => o.key.endsWith(`/${assetId}`))) {
        await this.removeObject(orgId, assetId, copy.key);
      }
    } catch (err) {
      this.logger.warn('public copies not removed', { orgId, assetId, err });
    }
  }

  private async removeObject(orgId: string, assetId: string, key: string): Promise<void> {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn('stored object not removed', { orgId, assetId, err: error });
    }
  }
}

function sizeLabel(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${Number.isInteger(value) ? value : value.toFixed(1)} ${units[unit]}`;
}
