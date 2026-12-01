import { sql, type SQL } from "drizzle-orm";
import type { AssetLinks, FileUrls } from "@headless-lms/core/assets";
import type { CommunitiesScope, PermissionReach } from "@headless-lms/core/content";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import type { CommunityStandingOf } from "../access.js";
import { textArray } from "../organizations/sql.js";

export interface ContentQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
  links: AssetLinks;
}

export function covers(reach: PermissionReach, contentId: SQL): SQL {
  if (reach.org) {
    return sql`true`;
  }
  return reach.content.length > 0
    ? sql`${contentId} = any(${textArray(reach.content)})`
    : sql`false`;
}

export function standingOfViewer(
  scope: Pick<CommunitiesScope, "reads" | "moderates">,
): CommunityStandingOf {
  return (communityId) => ({
    reads: covers(scope.reads, communityId),
    moderates: covers(scope.moderates, communityId),
  });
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
