import { KEYS, nanoid } from "platejs";

import { linkProps } from "../asset-urls";
import type { UploadedFile } from "../hooks/use-upload-file";

import { fileLabel } from "./file-link";

export interface MediaNodeSize {
  height?: number;
  width?: number;
}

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
    ...linkProps(file),
    ...(file.id ? { assetId: file.id } : {}),
  };
}

export function embedNodeProps(url: string, mediaType: string) {
  return {
    type: mediaType,
    url,
    ...(mediaType === KEYS.file && { name: fileLabel({ url }) }),
  };
}
