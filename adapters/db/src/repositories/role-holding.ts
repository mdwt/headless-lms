import { sql, type SQL } from "drizzle-orm";
import type { RoleKeys } from "@headless-lms/core/organizations";
import { holdsCommunity } from "./reporting-access.js";

type OrgUserColumns = { orgId: SQL; id: SQL; status: SQL };

export function holdsRoleOn(orgUser: OrgUserColumns, contentId: string, keys: RoleKeys): SQL {
  return sql`(${orgUser.status} = 'active' and exists (
    select 1 from role_assignments ra
    where ra.org_id = ${orgUser.orgId} and ra.org_user_id = ${orgUser.id}
      and ((ra.content_id is null and ra.role_key = any(${sql.param(keys.org)}::text[]))
        or (ra.content_id = ${contentId} and ra.role_key = any(${sql.param(keys.item)}::text[])))
  ))`;
}

export function opensEverySpaceOf(
  orgUser: OrgUserColumns,
  communityId: string,
  openers: { readers: RoleKeys; moderators: RoleKeys },
): SQL {
  return sql`(${holdsRoleOn(orgUser, communityId, openers.readers)}
    or (${holdsRoleOn(orgUser, communityId, openers.moderators)}
      and ${holdsCommunity(orgUser.orgId, orgUser.id, sql`${communityId}`)}))`;
}
