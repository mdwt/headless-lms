import { sql, type SQL } from "drizzle-orm";
import type { FileUrls } from "@headless-lms/core/assets";
import type { RoleDefinition } from "@headless-lms/core/organizations";
import type { CommentAuthor, FlagView } from "@headless-lms/core/types";
import { personBadge, type PersonBadgeRecord } from "../organizations/sql.js";
import { toDate } from "../../sql/values.js";

export function badgeJson(
  defaults: readonly RoleDefinition[],
  orgId: SQL,
  orgUserId: SQL,
  contentId: SQL,
): SQL<PersonBadgeRecord> {
  return sql<PersonBadgeRecord>`(
    select row_to_json(bj_person)
    from ${personBadge(defaults, orgId, orgUserId, contentId)} bj_person
  )`;
}

export function toAuthor(
  orgId: string,
  badge: PersonBadgeRecord,
  fileUrls: Pick<FileUrls, "publicImage">,
): CommentAuthor {
  const image = badge.image_asset_id
    ? fileUrls.publicImage(orgId, badge.id, badge.image_asset_id)
    : null;
  return {
    id: badge.id,
    firstName: badge.first_name,
    lastName: badge.last_name,
    displayName: badge.display_name,
    headline: badge.headline,
    image,
    imageAssetId: badge.image_asset_id,
    imageUrl: image,
    team: badge.team,
    roleName: badge.role_name,
  };
}

export interface FlagRecord {
  id: string;
  reason: string;
  createdAt: string;
  reporter: PersonBadgeRecord;
}

export function toFlagView(
  orgId: string,
  flag: FlagRecord,
  fileUrls: Pick<FileUrls, "publicImage">,
): FlagView {
  return {
    id: flag.id,
    reporter: toAuthor(orgId, flag.reporter, fileUrls),
    reason: flag.reason,
    createdAt: toDate(flag.createdAt),
  };
}
