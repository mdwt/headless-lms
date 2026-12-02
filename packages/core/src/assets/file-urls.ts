import type { ObjectStorage } from '../shared/ports.js';
import { PUBLIC_PREFIX } from '../types/index.js';

/** Public storage URLs for public images: a profile photo, or the thumbnail or cover of a
 *  published item. Every other file a response refers to carries a signed link from
 *  `AssetLinks`. */
export interface FileUrls {
  publicImage(orgId: string, ownerId: string, assetId: string): string;
}

export function publicImagePrefix(orgId: string, ownerId: string): string {
  return `${PUBLIC_PREFIX}${orgId}/${ownerId}/`;
}

export function publicImageKey(orgId: string, ownerId: string, assetId: string): string {
  return `${publicImagePrefix(orgId, ownerId)}${assetId}`;
}

export function createFileUrls(publicUrl: (key: string) => string): FileUrls {
  return {
    publicImage: (orgId, ownerId, assetId) => publicUrl(publicImageKey(orgId, ownerId, assetId)),
  };
}

export interface AssetLinks {
  sign(key: string, saveAs?: string): Promise<string>;
}

const EXTENSION = /\.[A-Za-z0-9]{1,10}$/;

export function savedName(key: string, name: string): string {
  const extension = EXTENSION.exec(key)?.[0];
  return extension && !name.toLowerCase().endsWith(extension.toLowerCase())
    ? `${name}${extension}`
    : name;
}

export function createAssetLinks(
  storage: Pick<ObjectStorage, 'presignDownload'>,
  expiresInSeconds: number,
): AssetLinks {
  return {
    sign: (key, saveAs) =>
      storage.presignDownload({
        key,
        expiresInSeconds,
        ...(saveAs === undefined ? {} : { downloadFilename: savedName(key, saveAs) }),
      }),
  };
}
