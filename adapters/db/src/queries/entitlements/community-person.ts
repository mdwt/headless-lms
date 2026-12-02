import { sql, type SQL } from "drizzle-orm";
import type { RoleDefinition } from "@headless-lms/core/organizations";
import { contains } from "../../sql/contains.js";
import { personBadges } from "../organizations/sql.js";
import type { EntitlementsQueryPorts } from "../entitlements.js";

export type CommunityPersonRecord = {
  org_user_id: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  headline: string | null;
  bio: string | null;
  image_asset_id: string | null;
  email: string | null;
  team: boolean;
  role_name: string | null;
};

export function communityPerson(
  defaults: readonly RoleDefinition[],
  orgId: string,
  orgUserId: SQL,
  communityId: SQL,
): SQL {
  return sql`(
    select cp_badge.id as org_user_id,
      cp_badge.first_name, cp_badge.last_name, cp_badge.display_name, cp_badge.headline,
      cp_badge.bio, cp_badge.image_asset_id, cp_person.email, cp_badge.team, cp_badge.role_name
    from ${personBadges(defaults, sql`${orgId}`, orgUserId, communityId)} cp_badge
    join person cp_person on cp_person.id = cp_badge.id
  )`;
}

export function toCommunityPerson(
  ports: EntitlementsQueryPorts,
  orgId: string,
  row: CommunityPersonRecord,
) {
  return {
    orgUserId: row.org_user_id,
    firstName: row.first_name,
    lastName: row.last_name,
    displayName: row.display_name,
    headline: row.headline,
    bio: row.bio,
    image: row.image_asset_id
      ? ports.fileUrls.publicImage(orgId, row.org_user_id, row.image_asset_id)
      : null,
    email: row.email,
    team: row.team,
    roleName: row.role_name,
  };
}

export function personMatches(person: SQL, search: string): SQL {
  return sql`(
    ${contains(sql`${person}.first_name`, search)}
    or ${contains(sql`${person}.last_name`, search)}
    or ${contains(sql`concat_ws(' ', ${person}.first_name, ${person}.last_name)`, search)}
    or ${contains(sql`${person}.display_name`, search)}
    or ${contains(sql`${person}.email`, search)}
  )`;
}
