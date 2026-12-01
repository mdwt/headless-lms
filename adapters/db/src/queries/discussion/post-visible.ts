import { sql, type SQL } from "drizzle-orm";
import { opensSpaceWith, type CommunityStandingOf } from "../access.js";

export function postVisibleWith(
  standing: CommunityStandingOf,
  orgId: SQL,
  orgUserId: SQL,
  post: SQL,
): SQL {
  const { moderates } = standing(sql`${post}.community_id`);
  return sql`(
    ${opensSpaceWith(standing, orgId, orgUserId, sql`${post}.space_id`)}
    and (
      ${post}.org_user_id = ${orgUserId}
      or ${post}.status = 'published'
      or (${moderates} and ${post}.status in ('pending', 'removed'))
    )
  )`;
}
