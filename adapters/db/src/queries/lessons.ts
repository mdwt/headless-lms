import { sql, type SQL } from "drizzle-orm";
import { holdsActiveGrant } from "./access.js";
import { activityIsPublished } from "./progress/sql.js";

export function grantOpensLesson(orgId: SQL, orgUserId: SQL, course: SQL, activity: SQL): SQL {
  return sql`(
    ${course}.status = 'published'
    and ${activityIsPublished(activity)}
    and ${holdsActiveGrant(orgId, orgUserId, sql`${course}.id`)}
  )`;
}
