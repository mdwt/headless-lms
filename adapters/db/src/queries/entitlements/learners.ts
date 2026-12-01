import { sql, type SQL } from "drizzle-orm";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  CourseLearnerSort,
  CourseLearnersPage,
  CourseLearnersQuery,
  GrantStatus,
} from "@headless-lms/core/types";
import { contains } from "../../repositories/contains.js";
import { grantOpens, grantStatus } from "../access.js";
import type { QueryDb } from "../db.js";
import { personCtes, toDate } from "../organizations/sql.js";
import { pageBounds, toPage, type Counted } from "../page.js";
import type { EntitlementsQueryPorts } from "./grants.js";

type LearnerRecord = Counted & {
  found: boolean;
  active: number;
  expired: number;
  revoked: number;
  total_activities: number;
  org_user_id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  image_asset_id: string | null;
  status: GrantStatus;
  source: string;
  granted_at: Date | string;
  expires_at: Date | string | null;
  revoked_at: Date | string | null;
  completed_activities: number;
  progress: number;
  last_activity_at: Date | string | null;
  completed_at: Date | string | null;
};

function orderOf(sort: CourseLearnerSort | undefined): SQL {
  const direction = sort?.startsWith("-") ? sql`desc` : sql`asc`;
  switch (sort?.replace(/^-/, "")) {
    case "grantedAt":
      return sql`m.granted_at ${direction}`;
    case "lastActivityAt":
      return sql`m.last_activity_at ${direction} nulls last`;
    case "progress":
      return sql`m.completed_activities ${direction}`;
    default:
      return sql`m.first_name ${direction} nulls last, m.last_name ${direction} nulls last, m.email ${direction} nulls last`;
  }
}

export async function listCourseLearners(
  db: QueryDb,
  ports: EntitlementsQueryPorts,
  courseId: string,
  query: CourseLearnersQuery,
  scope: QueryScope,
): Promise<CourseLearnersPage> {
  const orgId = scope.orgId;
  const search = query.search?.trim();
  const status = grantStatus(sql`e`);
  const result = await db.execute<LearnerRecord>(sql`
    with ${personCtes(orgId)},
    course as (
      select c.id from courses c where c.org_id = ${orgId} and c.id = ${courseId}
    ),
    learner_grant as (
      select distinct on (e.org_user_id)
        e.org_user_id, ${status} as status, e.source, e.granted_at, e.expires_at, e.revoked_at
      from entitlements e
      where e.org_id = ${orgId}
        and exists (select 1 from course)
        and ${grantOpens(sql`e`, sql`${courseId}`)}
      order by e.org_user_id,
        array_position(array['active', 'expired', 'revoked'], ${status}),
        e.expires_at desc nulls first,
        e.granted_at desc
    ),
    lesson as (
      select a.id from activities a
      where a.org_id = ${orgId}
        and a.course_id = ${courseId}
        and coalesce((a.settings ->> 'published')::boolean, true)
    ),
    course_progress as (
      select pr.org_user_id,
        (count(*) filter (
          where pr.target_type = 'activity' and pr.completed_at is not null
        ))::int as completed_activities,
        max(pr.updated_at) as last_activity_at,
        max(pr.completed_at) filter (where pr.target_type = 'course') as completed_at
      from progress_records pr
      where pr.org_id = ${orgId}
        and (
          (pr.target_type = 'activity' and pr.target_id in (select id from lesson))
          or (pr.target_type = 'course' and pr.target_id = ${courseId})
        )
      group by pr.org_user_id
    ),
    learner as (
      select g.org_user_id, g.status, g.source, g.granted_at, g.expires_at, g.revoked_at,
        p.first_name, p.last_name, p.email, p.image_asset_id,
        coalesce(cp.completed_activities, 0) as completed_activities,
        cp.last_activity_at, cp.completed_at
      from learner_grant g
      join person p on p.id = g.org_user_id
      left join course_progress cp on cp.org_user_id = g.org_user_id
      ${
        search
          ? sql`where (
              ${contains(sql`p.first_name`, search)}
              or ${contains(sql`p.last_name`, search)}
              or ${contains(sql`p.email`, search)}
              or ${contains(sql`p.display_name`, search)}
              or ${contains(sql`concat_ws(' ', p.first_name, p.last_name)`, search)}
            )`
          : sql``
      }
    ),
    matched as (
      select l.* from learner l
      ${query.status ? sql`where l.status = ${query.status}` : sql``}
    ),
    paged as (
      select m.*,
        (row_number() over (order by ${orderOf(query.sort)}, m.org_user_id))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(query)}
    )
    select counted.total, counted.found, counted.active, counted.expired, counted.revoked,
      counted.total_activities, paged.ordinal as position,
      paged.org_user_id, paged.first_name, paged.last_name, paged.email, paged.image_asset_id,
      paged.status, paged.source, paged.granted_at, paged.expires_at, paged.revoked_at,
      paged.completed_activities,
      case
        when counted.total_activities = 0 then 0
        else round(
          least(paged.completed_activities::numeric / counted.total_activities, 1) * 100
        )::int
      end as progress,
      paged.last_activity_at, paged.completed_at
    from (
      select (select count(*)::int from matched) as total,
        exists (select 1 from course) as found,
        (count(*) filter (where l.status = 'active'))::int as active,
        (count(*) filter (where l.status = 'expired'))::int as expired,
        (count(*) filter (where l.status = 'revoked'))::int as revoked,
        (select count(*)::int from lesson) as total_activities
      from learner l
    ) counted
    left join paged on true
    order by paged.ordinal
  `);
  const [first] = result.rows;
  if (!first?.found) {
    throw new NotFoundError("Course", courseId);
  }
  const page = toPage(result.rows, query, (row) => ({
    id: row.org_user_id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    image: row.image_asset_id
      ? ports.fileUrls.publicImage(orgId, row.org_user_id, row.image_asset_id)
      : null,
    status: row.status,
    source: row.source,
    grantedAt: toDate(row.granted_at),
    expiresAt: toDate(row.expires_at),
    revokedAt: toDate(row.revoked_at),
    totalActivities: row.total_activities,
    completedActivities: row.completed_activities,
    progress: row.progress,
    lastActivityAt: toDate(row.last_activity_at),
    completedAt: toDate(row.completed_at),
  }));
  return {
    ...page,
    counts: { active: first.active, expired: first.expired, revoked: first.revoked },
  };
}
