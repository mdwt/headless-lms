// reporting/admin — a course's learners: each grant that opens the course, with the person and their
// progress, searched, sorted and paged in one query.
import { sql, type SQL } from "drizzle-orm";
import { parseSort } from "@headless-lms/core/schemas";
import type {
  CourseLearner,
  CourseLearnersQuery,
  Page,
} from "@headless-lms/core/reporting/admin";
import type { DbExecutor } from "../client.js";
import { entitlements } from "../schema/entitlements.js";
import { grantExpired } from "./grant-covers.js";
import { grantOpensItem } from "./reporting-access.js";
import { activityPublished } from "./activity-published.js";
import {
  listPage,
  orgUserRef,
  personColumns,
  personJoin,
  personOrder,
  personSearch,
  profileFrom,
  type PersonRow,
} from "./person.js";

const ou = orgUserRef("ou");

export function learnerGrantRows(orgId: string, courseId: string): SQL {
  const expired = grantExpired(entitlements.expiresAt);
  return sql`
    select distinct on (${entitlements.orgUserId})
      ${entitlements.orgUserId} as org_user_id,
      case
        when ${entitlements.status} = 'revoked' then 'revoked'
        when ${expired} then 'expired'
        else 'active'
      end as grant_status,
      ${entitlements.source} as source,
      ${entitlements.grantedAt} as granted_at,
      ${entitlements.expiresAt} as expires_at,
      ${entitlements.revokedAt} as revoked_at
    from ${entitlements}
    where ${entitlements.orgId} = ${orgId} and ${grantOpensItem(orgId, courseId, "course")}
    order by ${entitlements.orgUserId},
      case when ${entitlements.status} = 'revoked' then 2 when ${expired} then 1 else 0 end,
      ${entitlements.expiresAt} desc nulls first,
      ${entitlements.grantedAt} desc`;
}

function timestamp(value: Date | string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

type LearnerRecord = PersonRow & {
  id: string;
  grant_status: CourseLearner["status"];
  source: string;
  granted_at: Date | string;
  expires_at: Date | string | null;
  revoked_at: Date | string | null;
  completed_activities: number | string;
  last_activity_at: Date | string | null;
  completed_at: Date | string | null;
};

export async function courseLearnerPage(
  db: DbExecutor,
  orgId: string,
  courseId: string,
  query: CourseLearnersQuery,
): Promise<Page<CourseLearner> | null> {
  const { field, direction } = parseSort(query.sort ?? "name");
  const way = direction === "desc" ? sql`desc` : sql`asc`;
  const id = sql`listed.id`;
  const order = (() => {
    switch (field) {
      case "grantedAt":
        return sql`listed.granted_at ${way}, ${id} ${way}`;
      case "lastActivityAt":
        return sql`listed.last_activity_at ${way} nulls last, ${id} ${way}`;
      case "progress":
        return sql`listed.completed_activities ${way}, ${id} ${way}`;
      case "email":
        return personOrder("email", direction, id);
      default:
        return personOrder("name", direction, id);
    }
  })();
  const filters = [
    query.status ? sql`listed.grant_status = ${query.status}` : undefined,
    personSearch(query.search, "admin"),
  ].filter((filter): filter is SQL => filter !== undefined);
  const page = await listPage<LearnerRecord>(db, {
    with: sql`learner_grant as (${learnerGrantRows(orgId, courseId)})`,
    listed: sql`
      select ou.id, lg.grant_status, lg.source, lg.granted_at, lg.expires_at, lg.revoked_at,
        coalesce(cr.completed_activities, 0) as completed_activities,
        cr.last_activity_at, cr.completed_at,
        ${personColumns(ou)}
      from learner_grant lg
      join org_users ou on ou.org_id = ${orgId} and ou.id = lg.org_user_id
      ${personJoin(orgId, ou)}
      left join progress_records cr
        on cr.org_id = ${orgId} and cr.org_user_id = ou.id
        and cr.target_type = 'course' and cr.target_id = ${courseId}`,
    where: filters.length > 0 ? sql.join(filters, sql` and `) : undefined,
    order,
    page: query.page,
    pageSize: query.pageSize,
    head: sql`exists (select 1 from courses c where c.org_id = ${orgId} and c.id = ${courseId}) as found,
      (select count(*)::int from activities a
        where a.org_id = ${orgId} and a.course_id = ${courseId}
          and ${activityPublished(sql`a.settings`)}) as total_activities`,
  });
  if (page.head.found !== true) {
    return null;
  }
  const totalActivities = Number(page.head.total_activities ?? 0);
  return {
    rows: page.rows.map((row) => {
      const person = profileFrom(row.id, row);
      const done = Number(row.completed_activities);
      return {
        id: row.id,
        firstName: person.firstName,
        lastName: person.lastName,
        email: person.email,
        image: person.image,
        status: row.grant_status,
        source: row.source,
        grantedAt: new Date(row.granted_at).toISOString(),
        expiresAt: timestamp(row.expires_at),
        revokedAt: timestamp(row.revoked_at),
        totalActivities,
        completedActivities: done,
        progress: totalActivities > 0 ? Math.round(Math.min(done / totalActivities, 1) * 100) : 0,
        lastActivityAt: timestamp(row.last_activity_at),
        completedAt: timestamp(row.completed_at),
      };
    }),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
