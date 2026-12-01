import type { Asset, RequestUploadInput } from './model.js';
import type { OutboxAppender, UnitOfWork } from '../shared/ports.js';
import type { Actor } from '../shared/actor.js';
import type { AssetKind, ContentType } from '../types/index.js';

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
  ): Promise<{ id: string; contentId: string | null }[]>;
}

export interface ReadyFile {
  filename: string;
  contentType: string;
  size: number;
}

export interface FileLinkRequest {
  assetId: string;
  /** Download the file under this name instead of showing it. */
  saveAs?: string;
}

export interface AssetFiles {
  /** Ready files of the org among these ids, with what a download shows of them. */
  readyFiles(orgId: string, assetIds: readonly string[]): Promise<Record<string, ReadyFile>>;
  /** Signed storage links to the ready files of the org among these, keyed by asset id,
   *  for a caller that has already checked access. */
  fileLinks(orgId: string, files: readonly FileLinkRequest[]): Promise<Record<string, string>>;
  syncPublicImages(orgId: string, ownerId: string, assetIds: readonly string[]): Promise<void>;
}

/** A registered upload: the pending asset and the presigned request that stores its bytes. */
export interface PendingUpload {
  asset: Asset;
  uploadUrl: string;
  method: 'PUT';
  expiresInSeconds: number;
  headers: Record<string, string>;
}

export interface AssetsService
  extends MemberImageReader, MemberUploadReader, LibraryAssetReader, AssetFiles {
  /** Registers a library upload, or with `source: member` an upload of the caller's own. */
  requestUpload(input: RequestUploadInput, actor: Actor): Promise<PendingUpload>;
  /** Makes a pending upload ready: a library upload for whoever reaches it, a member upload for its uploader. */
  confirm(id: string, actor: Actor): Promise<Asset>;
  /** Deletes an asset: the caller's own member upload, or any asset with `media:delete`. */
  remove(id: string, actor: Actor): Promise<void>;
  removeUnattached(orgId: string, now: Date): Promise<number>;
}

export interface ContentTypeReader {
  contentTypeOf(orgId: string, contentId: string): Promise<ContentType | null>;
}

export interface AssetUsageReader {
  assetsInUse(orgId: string, assetIds: string[]): Promise<string[]>;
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
}

export interface AssetsWriteScope {
  assets: AssetsRepository;
  outbox: OutboxAppender;
}

export type AssetsUnitOfWork = UnitOfWork<AssetsWriteScope>;
