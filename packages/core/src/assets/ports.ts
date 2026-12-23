import type { Asset, RequestUploadInput } from './model.js';
import type { OutboxAppender, UnitOfWork } from '../shared/ports.js';
import type { Actor } from '../shared/actor.js';
import type { AssetKind, AssetUse, ContentType } from '../types/index.js';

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

export interface LibraryAssetReader {
  libraryAssetsFor(
    orgId: string,
    assetIds: string[],
  ): Promise<{ id: string; contentId: string | null; downloadable: boolean }[]>;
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
  extends MemberImageReader, MemberUploadReader, LibraryAssetReader, AssetFiles {
  requestUpload(input: RequestUploadInput, actor: Actor): Promise<PendingUpload>;
  confirm(id: string, actor: Actor): Promise<Asset>;
  remove(id: string, actor: Actor): Promise<void>;
  assetUses(orgId: string, assetId: string): Promise<AssetUse[]>;
  removeUnattached(orgId: string, now: Date): Promise<number>;
  auditVideoHosts(): Promise<void>;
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

export interface AssetsRepository {
  insert(orgId: string, asset: Asset): Promise<Asset>;
  findById(orgId: string, id: string): Promise<Asset | null>;
  findByIds(orgId: string, ids: string[]): Promise<Asset[]>;
  markReady(
    orgId: string,
    id: string,
    patch: Pick<Asset, 'key' | 'kind' | 'size' | 'contentType'>,
  ): Promise<Asset | null>;
  delete(orgId: string, id: string): Promise<boolean>;
  listMemberUploadsBefore(orgId: string, before: Date): Promise<Asset[]>;
  heldKeys(orgId: string, keys: string[]): Promise<string[]>;
  hostCounts(): Promise<{ host: string; count: number }[]>;
}

export interface AssetsWriteScope {
  assets: AssetsRepository;
  outbox: OutboxAppender;
}

export type AssetsUnitOfWork = UnitOfWork<AssetsWriteScope>;
