import { sql, type SQL } from "drizzle-orm";
import { MODERATOR_STATUSES, READER_STATUSES } from "@headless-lms/core/discussion";
import { opensSpace, type Standing } from "../access.js";
import { textArray } from "../../sql/values.js";

export function postStatusShown(who: Standing, post: SQL): SQL {
  const { moderates } = who.at(sql`${post}.community_id`);
  return sql`(
    ${post}.org_user_id = ${who.orgUserId}
    or ${post}.status = any(${textArray(READER_STATUSES)})
    or (${moderates} and ${post}.status = any(${textArray(MODERATOR_STATUSES)}))
  )`;
}

export function postVisible(who: Standing, post: SQL): SQL {
  return sql`(
    ${opensSpace(who, sql`${post}.space_id`)}
    and ${postStatusShown(who, post)}
  )`;
}
