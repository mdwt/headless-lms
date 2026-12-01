import { sql, type SQL } from "drizzle-orm";
import { MODERATOR_STATUSES, READER_STATUSES } from "@headless-lms/core/discussion";
import { opensSpaceWith, type CommunityStandingOf } from "../access.js";
import { textArray } from "../organizations/sql.js";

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
      or ${post}.status = any(${textArray(READER_STATUSES)})
      or (${moderates} and ${post}.status = any(${textArray(MODERATOR_STATUSES)}))
    )
  )`;
}
