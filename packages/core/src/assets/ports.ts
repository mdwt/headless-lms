import type { Asset, AssetUsageReport, RequestUploadInput } from './model.js';
import type { OutboxAppender, UnitOfWork, VideoNotificationRequest } from '../shared/ports.js';
import type { Actor } from '../shared/actor.js';
import type { AssetKind, AssetStatus, AssetUse, ContentType } from '../types/index.js';

export interface MemberImageReader {
  ownsImage(orgId: string, assetId: string, orgUserId: string): Promise<boolean>;
}

export interface MemberUpload {
  id: string;
  kind: AssetKind;
  filename: string;
  contentType: string;
  size: number;
}

export interface MemberUploadReader {
  ownsUpload(orgId: string, assetId: string, orgUserId: string): Promise<boolean>;
  memberUploads(orgId: string, assetIds: string[]): Promise<MemberUpload[]>;
}

export interface LibraryAsset {
  id: string;
  contentId: string | null;
  kind: AssetKind;
  status: AssetStatus;
  downloadable: boolean;
}

export interface LibraryAssetReader {
  libraryAssetsFor(orgId: string, assetIds: string[]): Promise<LibraryAsset[]>;
}

export interface ReadyFile {
  filename: string;
  contentType: string;
  size: number;
}

export interface AssetFiles {
  /** Ready files of the org among these ids, with what a download shows of them. */
  readyFiles(orgId: string, assetIds: readonly string[]): Promise<Record<string, ReadyFile>>;
  syncPublicImages(orgId: string, ownerId: string, assetIds: readonly string[]): Promise<void>;
}

export interface LibraryVideo {
  host: string;
  key: string;
}

export interface LibraryVideos {
  libraryVideos(orgId: string): Promise<LibraryVideo[]>;
  scheduleVideoRemoval(orgId: string, videos: readonly LibraryVideo[]): Promise<void>;
}

export type PendingUpload = { asset: Asset; uploadUrl: string; expiresInSeconds: number } & (
  | { protocol: 'put'; method: 'PUT'; headers: Record<string, string> }
  | { protocol: 'chunked-put'; chunkSize: number }
  | {
      protocol: 'tus';
      create: boolean;
      headers: Record<string, string>;
      metadata: Record<string, string>;
      chunkSize: number | null;
    }
);

export interface AssetsService
  extends MemberImageReader, MemberUploadReader, LibraryAssetReader, AssetFiles, LibraryVideos {
  requestUpload(input: RequestUploadInput, actor: Actor): Promise<PendingUpload>;
  confirm(id: string, actor: Actor): Promise<Asset>;
  remove(id: string, actor: Actor): Promise<void>;
  assetUses(orgId: string, assetId: string): Promise<AssetUse[]>;
  removeUnattached(orgId: string, now: Date): Promise<number>;
  auditVideoHosts(): Promise<void>;
  removeVideos(
    orgId: string,
    videos: readonly LibraryVideo[],
  ): Promise<{ removed: number; failed: number }>;
  refreshVideo(orgId: string, assetId: string, hostId?: string): Promise<Asset | null>;
  videoNotification(hostId: string, request: VideoNotificationRequest): Promise<void>;
  refreshDueVideos(now: Date): Promise<{ refreshed: number; failed: number }>;
  reportVideoUsage(now: Date): Promise<{ reported: number; failed: number }>;
}

export interface ContentTypeReader {
  contentTypeOf(orgId: string, contentId: string): Promise<ContentType | null>;
}

export interface AssetUsageReader {
  assetsInUse(orgId: string, assetIds: string[]): Promise<string[]>;
}

export interface AssetUseReader {
  assetUses(orgId: string, assetId: string): Promise<AssetUse[]>;
}

export interface OrgDirectory {
  orgIds(): Promise<string[]>;
}

export interface OrgVideoUsage {
  orgId: string;
  videos: number;
  storedSeconds: number;
  storedBytes: number;
}

export interface AssetsRepository {
  insert(orgId: string, asset: Asset): Promise<Asset>;
  findById(orgId: string, id: string): Promise<Asset | null>;
  findByIds(orgId: string, ids: string[]): Promise<Asset[]>;
  markReady(
    orgId: string,
    id: string,
    patch: Pick<Asset, 'key' | 'kind' | 'size' | 'contentType'>,
  ): Promise<Asset | null>;
  delete(orgId: string, id: string): Promise<Asset | null>;
  listMemberUploadsBefore(orgId: string, before: Date): Promise<Asset[]>;
  heldKeys(orgId: string, keys: string[]): Promise<string[]>;
  libraryVideos(orgId: string): Promise<LibraryVideo[]>;
  hostCounts(): Promise<{ host: string; count: number }[]>;
  markChecked(orgId: string, id: string, at: Date): Promise<void>;
  startProcessing(
    orgId: string,
    id: string,
    patch: { key: string; percent: number | null },
  ): Promise<Asset | null>;
  raisePercent(orgId: string, id: string, percent: number): Promise<Asset | null>;
  replaceKey(orgId: string, id: string, key: string): Promise<void>;
  markVideoReady(
    orgId: string,
    id: string,
    patch: Pick<Asset, 'key' | 'size' | 'contentType' | 'durationSeconds'>,
  ): Promise<Asset | null>;
  markFailed(orgId: string, id: string, reason: string, fromReady: boolean): Promise<Asset | null>;
  expireUpload(orgId: string, id: string, reason: string): Promise<Asset | null>;
  dueVideos(
    now: Date,
    perHost: number,
    neverAsked: string,
  ): Promise<{ orgId: string; id: string; host: string }[]>;
  findByHostKey(host: string, key: string): Promise<Asset | null>;
  videoUsageByOrg(host: string, day: string): Promise<OrgVideoUsage[]>;
  insertUsageReport(report: AssetUsageReport): Promise<boolean>;
  firstUsageDay(host: string): Promise<string | null>;
  reportedUsageDays(host: string, from: string): Promise<string[]>;
  unreadUsage(host: string, day: string): Promise<AssetUsageReport[]>;
  markUsageRead(report: AssetUsageReport): Promise<boolean>;
}

export interface AssetsWriteScope {
  assets: AssetsRepository;
  outbox: OutboxAppender;
}

export type AssetsUnitOfWork = UnitOfWork<AssetsWriteScope>;
