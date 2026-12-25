import type { ContentQueryPorts } from "../content.js";

export interface StoredImage {
  orgId: string;
  ownerId: string;
  assetId: string | null;
  key: string | null;
  shownPublicly: boolean;
}

export async function imageUrl(
  ports: ContentQueryPorts,
  image: StoredImage,
): Promise<string | null> {
  if (!image.assetId) {
    return null;
  }
  if (image.shownPublicly) {
    return ports.fileUrls.publicImage(image.orgId, image.ownerId, image.assetId);
  }
  return image.key ? ports.links.sign(image.key) : null;
}
