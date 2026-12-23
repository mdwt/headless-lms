import { savedName, type AssetLinks } from "@headless-lms/core/assets";
import type { Asset, Logger } from "@headless-lms/core/types";

export interface StoredFile extends Pick<Asset, "host" | "key" | "kind" | "source" | "filename"> {
  assetId: string;
}

export function isLibraryVideo(file: Pick<Asset, "kind" | "source">): boolean {
  return file.source === "library" && file.kind === "video";
}

export async function nullWhenRefused<T>(sign: () => Promise<T>): Promise<T | null> {
  try {
    return await sign();
  } catch {
    return null;
  }
}

export async function savedFileUrl(
  ports: { links: AssetLinks; logger: Logger },
  file: StoredFile,
  displayName: string | null,
): Promise<string | null> {
  const name = displayName ?? file.filename;
  if (!isLibraryVideo(file)) {
    return ports.links.sign(file.key, name);
  }
  const { assetId, host, key } = file;
  return nullWhenRefused(async () => {
    const url = await ports.links.videoDownload(
      { id: assetId, host, key },
      savedName(file.filename, name),
    );
    if (url === null) {
      ports.logger.error("video left out — its host hands out no file", { assetId, host });
    }
    return url;
  });
}
