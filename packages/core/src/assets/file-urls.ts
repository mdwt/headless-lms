import { describeError, noopLogger } from '../shared/logger.js';
import type { Logger, ObjectStorage, VideoHost, VideoPlayback } from '../shared/ports.js';
import { PUBLIC_PREFIX } from '../types/index.js';

export const STORAGE_HOST = 'storage';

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
  video(file: { id: string; host: string; key: string }, saveAs?: string): Promise<VideoPlayback>;
  videoDownload(
    file: { id: string; host: string; key: string },
    saveAs: string,
  ): Promise<string | null>;
  downloadableHosts(): string[];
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
  video: { hosts: readonly VideoHost[]; logger?: Logger },
): AssetLinks {
  const hosts = new Map(video.hosts.map((host) => [host.id, host]));
  const logger = video.logger ?? noopLogger;
  const signedBy = async <T>(
    file: { id: string; host: string },
    sign: (host: VideoHost) => Promise<T>,
  ): Promise<T> => {
    const host = hosts.get(file.host);
    if (!host) {
      logger.error('video link refused — its host is not wired', {
        assetId: file.id,
        host: file.host,
      });
      throw new Error(`The video host ${file.host} of the asset ${file.id} is not wired`);
    }
    try {
      return await sign(host);
    } catch (err) {
      logger.error('video link refused — its host could not sign it', {
        assetId: file.id,
        host: file.host,
        error: describeError(err),
      });
      throw err;
    }
  };
  return {
    sign: (key, saveAs) =>
      storage.presignDownload({
        key,
        expiresInSeconds,
        ...(saveAs === undefined ? {} : { downloadFilename: savedName(key, saveAs) }),
      }),
    video: (file, saveAs) =>
      signedBy(file, async (host) =>
        host.playback(file.key, {
          expiresInSeconds,
          ...(saveAs === undefined ? {} : { filename: saveAs }),
        }),
      ),
    videoDownload: (file, saveAs) =>
      signedBy(
        file,
        async (host) =>
          (await host.download?.(file.key, { expiresInSeconds, filename: saveAs })) ?? null,
      ),
    downloadableHosts: () =>
      [...hosts.values()].filter((host) => host.download !== undefined).map((host) => host.id),
  };
}
