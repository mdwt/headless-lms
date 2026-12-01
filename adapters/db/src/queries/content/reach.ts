import type { AssetLinks, FileUrls } from "@headless-lms/core/assets";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import type { NotificationCategoryLists } from "@headless-lms/core/shared/notification-categories";

export interface ContentQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
  links: AssetLinks;
  categoryLists: NotificationCategoryLists;
}

export const CONTENT_SETTINGS = "content";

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
