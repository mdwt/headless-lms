import { KEYS, nanoid } from "platejs";

import type { UploadedFile } from "../hooks/use-upload-file";

export interface MediaNodeSize {
  height?: number;
  width?: number;
}

/**
 * Node props for a media block backed by a host asset. Shared by the upload
 * path and the library-pick path so both persist the same durable `assetId`.
 * The `url`, `delivery` and a File block's `downloadUrl` serve this session; the
 * editor drops them from every config it hands back, and the host serves them
 * with the content.
 * `assetId` is omitted when the host tracks no asset (local object-URL fallback).
 */
export function mediaNodeProps(
  file: UploadedFile,
  mediaType: string,
  opts: { placeholderId?: string; size?: MediaNodeSize | null } = {},
) {
  return {
    id: nanoid(),
    initialHeight: opts.size?.height,
    initialWidth: opts.size?.width,
    isUpload: true,
    name: mediaType === KEYS.file ? file.name : "",
    placeholderId: opts.placeholderId,
    type: mediaType,
    url: file.url,
    delivery: file.delivery,
    ...(mediaType === KEYS.file ? { downloadUrl: file.downloadUrl } : {}),
    ...(file.id ? { assetId: file.id } : {}),
  };
}
