// reporting/admin — Drizzle repository.
import { and, asc, desc, eq, exists, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  AdminReportRepository,
  CommunityAnalytics,
  CommunityMembersQuery,
  CourseActivityEngagement,
  CourseAnalytics,
  CourseEnrollmentPoint,
  CourseLearnerSort,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentPoint,
  EventAnalytics,
  EventAttendeeRow,
  LearnerGrantStatus,
  OverviewStats,
  Page,
  SpaceRosterEntry,
  SpaceRosterQuery,
  StudentAnalytics,
  StudentCourseProgress,
  StudentItem,
  StudentRow as StudentRecord,
  StudentsQuery,
} from "@headless-lms/core/reporting/admin";
import {
  commentFlags,
  comments,
  communities,
  contentAccess,
  courses,
  entitlements,
  invites,
  messageFlags,
  messages,
  orgUsers,
  roleAssignments,
  postFlags,
  posts,
  spaceMembers,
  spaces,
  users,
} from "../schema/index.js";
import { user } from "../schema/better-auth.js";
import type { OrgUserProfile, OrgUserStatus } from "@headless-lms/core/types";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import {
  orgUserProfileColumns,
  studentFirstName,
  studentLastName,
  studentProfileColumns,
} from "./org-user-profile.js";
import { translateDbErrors } from "./pg-errors.js";
import { grantExpired, grantOpens, oneOf } from "./grant-covers.js";
import { eventAnalyticsFigures, eventAttendeePage, upcomingEventCount } from "./event-reports.js";

const entitlementCountExpr = sql<number>`count(${entitlements.id})`;
function hasNoOrgRole(): SQL {
  return sql`not exists (
    select 1 from ${roleAssignments} ra
    where ra.org_id = ${orgUsers.orgId} and ra.org_user_id = ${orgUsers.id} and ra.content_id is null
  )`;
}

function invitedAs(roleKey: string): SQL {
  return sql`not exists (
    select 1 from ${invites} i
    where i.org_id = ${orgUsers.orgId} and lower(i.email) = lower(${users.email})
      and i.status = 'pending' and i.role <> ${roleKey}
  )`;
}

function isStudent(memberRoleKey: string): SQL {
  return and(
    hasNoOrgRole(),
    or(
      eq(orgUsers.status, "active"),
      and(eq(orgUsers.status, "invited"), invitedAs(memberRoleKey)),
    ),
  )!;
}

// The mean, over the courses the student can open, of the share of each
// course's published activities they completed: the same figure as
// studentAnalytics.avgProgress.
const avgProgressExpr = sql<number>`coalesce((
  select round(avg(per_course.progress))
  from (
    select case
      when count(a.id) = 0 then 0
      else round(
        least(count(pr.id) filter (where pr.completed_at is not null)::numeric / count(a.id), 1) * 100
      )
    end as progress
    from (
      select distinct ca.content_id
      from content_access ca
      join courses c on c.org_id = ca.org_id and c.id = ca.content_id
      where ca.org_id = ${orgUsers.orgId} and ca.org_user_id = ${orgUsers.id}
    ) held
    left join activities a
      on a.org_id = ${orgUsers.orgId}
      and a.course_id = held.content_id
      and coalesce((a.settings ->> 'published')::boolean, true)
    left join progress_records pr
      on pr.org_id = ${orgUsers.orgId}
      and pr.org_user_id = ${orgUsers.id}
      and pr.target_type = 'activity'
      and pr.target_id = a.id
    group by held.content_id
  ) per_course
), 0)::int`;

// Last learning activity: the newest touch on any of the student's progress
// records. A scalar subquery so it neither fans out the entitlement count nor
// widens the GROUP BY.
const lastActiveExpr = sql<Date | null>`(
  select max(pr.updated_at) from progress_records pr
  where pr.org_id = ${orgUsers.orgId} and pr.org_user_id = ${orgUsers.id}
)`;

interface StudentRow {
  id: string;
  email: string;
  image: string | null;
  firstName: string | null;
  lastName: string | null;
  status: OrgUserStatus;
  createdAt: Date;
  entitlementCount: number;
  avgProgress: number;
  lastActiveAt: Date | null;
}

function toStudent(row: StudentRow, items: StudentItem[]): StudentRecord {
  return {
    items,
    id: row.id,
    email: row.email,
    image: row.image ?? null,
    firstName: row.firstName,
    lastName: row.lastName,
    status: row.status,
    entitlementCount: Number(row.entitlementCount),
    avgProgress: Number(row.avgProgress),
    joinedAt: row.createdAt.toISOString(),
    lastActiveAt: row.lastActiveAt ? new Date(row.lastActiveAt).toISOString() : null,
  };
}

export class DrizzleAdminRepository implements AdminReportRepository {
  constructor(
    private readonly db: NodePgDatabase,
    private readonly logger: Logger = noopLogger,
  ) {}

  async overview(orgId: string): Promise<OverviewStats> {
    const [courseCounts] = await this.db
      .select({
        published: sql<number>`count(*) filter (where ${courses.status} = 'published')`,
        draft: sql<number>`count(*) filter (where ${courses.status} = 'draft')`,
      })
      .from(courses)
      .where(eq(courses.orgId, orgId));

    const [entitlementCounts] = await this.db
      .select({
        activeStudents: sql<number>`count(distinct ${contentAccess.orgUserId})`,
        expiringSoon: sql<number>`count(distinct ${contentAccess.entitlementId}) filter (where ${grantExpired(contentAccess.expiresAt, sql`now() + interval '14 days'`)})`,
      })
      .from(contentAccess)
      .where(eq(contentAccess.orgId, orgId));

    return {
      publishedCourses: Number(courseCounts?.published ?? 0),
      draftCourses: Number(courseCounts?.draft ?? 0),
      activeStudents: Number(entitlementCounts?.activeStudents ?? 0),
      expiringSoon: Number(entitlementCounts?.expiringSoon ?? 0),
      upcomingEvents: await upcomingEventCount(this.db, orgId),
    };
  }

  // Grants per day over the trailing window, zero-filled so the series has one
  // point per calendar day (UTC) even when nothing was granted.
  async enrollments(orgId: string, days: number): Promise<EnrollmentPoint[]> {
    const result = await this.db.execute(sql`
      select
        to_char(d.day, 'YYYY-MM-DD') as date,
        count(${entitlements.id})::int as count
      from generate_series(
        (now() at time zone 'utc')::date - (${days} - 1),
        (now() at time zone 'utc')::date,
        interval '1 day'
      ) as d(day)
      left join ${entitlements}
        on ${entitlements.orgId} = ${orgId}
        and (${entitlements.grantedAt} at time zone 'utc')::date = d.day::date
      group by d.day
      order by d.day
    `);
    const rows = result.rows as { date: string; count: number }[];
    return rows.map((r) => ({ date: r.date, count: Number(r.count) }));
  }

  private async courseExists(orgId: string, courseId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: courses.id })
      .from(courses)
      .where(and(eq(courses.orgId, orgId), eq(courses.id, courseId)));
    return row !== undefined;
  }

  async courseAnalytics(orgId: string, courseId: string): Promise<CourseAnalytics | null> {
    if (!(await this.courseExists(orgId, courseId))) {
      return null;
    }

    const cohort = sql`
      select distinct org_user_id from content_access
      where org_id = ${orgId}
        and content_id = ${courseId}
    `;
    const publishedActivities = sql`
      select a.id, a.settings, a.seq, a.module_id
      from activities a
      where a.org_id = ${orgId}
        and a.course_id = ${courseId}
        and coalesce((a.settings ->> 'published')::boolean, true)
    `;

    const summaryResult = await this.db.execute(sql`
      with cohort as (${cohort}),
      acts as (${publishedActivities}),
      per_learner as (
        select c.org_user_id,
          count(pr.id) filter (where pr.completed_at is not null) as done
        from cohort c
        left join progress_records pr
          on pr.org_id = ${orgId}
          and pr.org_user_id = c.org_user_id
          and pr.target_type = 'activity'
          and pr.target_id in (select id from acts)
        group by c.org_user_id
      )
      select
        (select count(*) from cohort)::int as enrolled,
        (
          select count(distinct pr.org_user_id) from progress_records pr
          where pr.org_id = ${orgId}
            and pr.org_user_id in (select org_user_id from cohort)
            and (
              (pr.target_type = 'activity' and pr.target_id in (select id from acts))
              or (pr.target_type = 'course' and pr.target_id = ${courseId})
            )
        )::int as started,
        (
          select count(*) from progress_records pr
          where pr.org_id = ${orgId}
            and pr.org_user_id in (select org_user_id from cohort)
            and pr.target_type = 'course'
            and pr.target_id = ${courseId}
            and pr.completed_at is not null
        )::int as completed,
        coalesce((
          select round(avg(least(done::numeric / nullif((select count(*) from acts), 0), 1) * 100))
          from per_learner
        ), 0)::int as avg_progress
    `);
    const summary = summaryResult.rows[0] as {
      enrolled: number;
      started: number;
      completed: number;
      avg_progress: number;
    };

    const funnelResult = await this.db.execute(sql`
      with cohort as (${cohort})
      select
        a.id,
        coalesce(a.settings ->> 'title', '') as title,
        m.id as module_id,
        m.title as module_title,
        count(pr.id)::int as started,
        count(pr.id) filter (where pr.completed_at is not null)::int as completed
      from activities a
      join modules m on m.org_id = a.org_id and m.id = a.module_id
      left join progress_records pr
        on pr.org_id = ${orgId}
        and pr.target_type = 'activity'
        and pr.target_id = a.id
        and pr.org_user_id in (select org_user_id from cohort)
      where a.org_id = ${orgId}
        and a.course_id = ${courseId}
        and coalesce((a.settings ->> 'published')::boolean, true)
      group by a.id, a.settings, m.id, m.title, m.seq, a.seq
      order by m.seq, a.seq
    `);
    const activities: CourseActivityEngagement[] = (
      funnelResult.rows as {
        id: string;
        title: string;
        module_id: string;
        module_title: string;
        started: number;
        completed: number;
      }[]
    ).map((r) => ({
      activityId: r.id,
      title: r.title,
      moduleId: r.module_id,
      moduleTitle: r.module_title,
      started: Number(r.started),
      completed: Number(r.completed),
    }));

    return {
      enrolled: Number(summary?.enrolled ?? 0),
      started: Number(summary?.started ?? 0),
      completed: Number(summary?.completed ?? 0),
      avgProgress: Number(summary?.avg_progress ?? 0),
      activities,
    };
  }

  // Grants per day for this course over the trailing window, zero-filled so the
  // series has one point per calendar day (UTC) even when nothing was granted.
  async courseEnrollments(
    orgId: string,
    courseId: string,
    days: number,
  ): Promise<CourseEnrollmentPoint[] | null> {
    if (!(await this.courseExists(orgId, courseId))) {
      return null;
    }
    const result = await this.db.execute(sql`
      select
        to_char(d.day, 'YYYY-MM-DD') as date,
        count(${entitlements.id})::int as count
      from generate_series(
        (now() at time zone 'utc')::date - (${days} - 1),
        (now() at time zone 'utc')::date,
        interval '1 day'
      ) as d(day)
      left join ${entitlements}
        on ${entitlements.orgId} = ${orgId}
        and ${entitlements.contentId} = ${courseId}
        and (${entitlements.grantedAt} at time zone 'utc')::date = d.day::date
      group by d.day
      order by d.day
    `);
    const rows = result.rows as { date: string; count: number }[];
    return rows.map((r) => ({ date: r.date, count: Number(r.count) }));
  }

  async courseLearners(
    orgId: string,
    courseId: string,
    query: CourseLearnersQuery,
  ): Promise<CourseLearnersPage | null> {
    if (!(await this.courseExists(orgId, courseId))) {
      return null;
    }
    const expired = grantExpired(entitlements.expiresAt);
    const grantStatus = sql<LearnerGrantStatus>`case
      when ${entitlements.status} = 'revoked' then 'revoked'
      when ${expired} then 'expired'
      else 'active'
    end`;
    const grantRank = sql`case
      when ${entitlements.status} = 'revoked' then 2
      when ${expired} then 1
      else 0
    end`;
    const learnerGrant = this.db.$with("learner_grant").as(
      this.db
        .selectDistinctOn([entitlements.orgUserId], {
          orgUserId: entitlements.orgUserId,
          status: grantStatus.as("grant_status"),
          source: entitlements.source,
          grantedAt: entitlements.grantedAt,
          expiresAt: entitlements.expiresAt,
          revokedAt:
            sql<Date | null>`case when ${entitlements.status} = 'revoked' then ${entitlements.updatedAt} end`.as(
              "revoked_at",
            ),
        })
        .from(entitlements)
        .where(
          and(eq(entitlements.orgId, orgId), grantOpens(entitlements, sql`${courseId}`, "course")),
        )
        .orderBy(
          entitlements.orgUserId,
          grantRank,
          sql`${entitlements.expiresAt} desc nulls first`,
          desc(entitlements.grantedAt),
        ),
    );
    const publishedActivities = sql`(
      select a.id from activities a
      where a.org_id = ${orgId}
        and a.course_id = ${courseId}
        and coalesce((a.settings ->> 'published')::boolean, true)
    )`;
    const completedActivities = sql<number>`(
      select count(*) from progress_records pr
      where pr.org_id = ${orgId}
        and pr.org_user_id = ${orgUsers.id}
        and pr.target_type = 'activity'
        and pr.completed_at is not null
        and pr.target_id in ${publishedActivities}
    )`;
    const lastActivityAt = sql<Date | string | null>`(
      select max(pr.updated_at) from progress_records pr
      where pr.org_id = ${orgId}
        and pr.org_user_id = ${orgUsers.id}
        and (
          (pr.target_type = 'activity' and pr.target_id in ${publishedActivities})
          or (pr.target_type = 'course' and pr.target_id = ${courseId})
        )
    )`;
    const completedAt = sql<Date | string | null>`(
      select pr.completed_at from progress_records pr
      where pr.org_id = ${orgId}
        and pr.org_user_id = ${orgUsers.id}
        and pr.target_type = 'course'
        and pr.target_id = ${courseId}
    )`;

    const filters: SQL[] = [eq(orgUsers.orgId, orgId)];
    const q = query.search?.trim();
    if (q) {
      const like = `%${q}%`;
      filters.push(
        or(ilike(studentFirstName, like), ilike(studentLastName, like), ilike(users.email, like))!,
      );
    }
    const matched = and(...filters);
    const where = query.status ? and(matched, eq(learnerGrant.status, query.status)) : matched;
    const learner = and(eq(orgUsers.orgId, orgId), eq(orgUsers.id, learnerGrant.orgUserId));
    const order = this.learnerOrder(query.sort, {
      grantedAt: sql`${learnerGrant.grantedAt}`,
      completedActivities,
      lastActivityAt,
    });

    const [statusCounts, [activityCount], rows] = await Promise.all([
      this.db
        .with(learnerGrant)
        .select({ status: learnerGrant.status, total: sql<number>`count(*)` })
        .from(learnerGrant)
        .innerJoin(orgUsers, learner)
        .innerJoin(users, eq(users.id, orgUsers.userId))
        .where(matched)
        .groupBy(learnerGrant.status),
      this.db
        .select({ total: sql<number>`count(*)` })
        .from(sql`${publishedActivities} as published_activities`),
      this.db
        .with(learnerGrant)
        .select({
          ...studentProfileColumns,
          status: learnerGrant.status,
          source: learnerGrant.source,
          grantedAt: learnerGrant.grantedAt,
          expiresAt: learnerGrant.expiresAt,
          revokedAt: learnerGrant.revokedAt,
          completedActivities,
          lastActivityAt,
          completedAt,
        })
        .from(learnerGrant)
        .innerJoin(orgUsers, learner)
        .innerJoin(users, eq(users.id, orgUsers.userId))
        .leftJoin(user, eq(user.id, users.externalId))
        .where(where)
        .orderBy(...order, asc(orgUsers.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
    ]);

    const totalActivities = Number(activityCount?.total ?? 0);
    const counts: Record<LearnerGrantStatus, number> = { active: 0, expired: 0, revoked: 0 };
    for (const row of statusCounts) {
      counts[row.status] = Number(row.total);
    }
    return {
      rows: rows.map((row) => {
        const done = Number(row.completedActivities);
        return {
          id: row.id,
          firstName: row.firstName,
          lastName: row.lastName,
          email: row.email,
          image: row.image ?? null,
          status: row.status,
          source: row.source,
          grantedAt: new Date(row.grantedAt).toISOString(),
          expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
          revokedAt: row.revokedAt ? new Date(row.revokedAt).toISOString() : null,
          totalActivities,
          completedActivities: done,
          progress: totalActivities > 0 ? Math.round(Math.min(done / totalActivities, 1) * 100) : 0,
          lastActivityAt: row.lastActivityAt ? new Date(row.lastActivityAt).toISOString() : null,
          completedAt: row.completedAt ? new Date(row.completedAt).toISOString() : null,
        };
      }),
      total: query.status ? counts[query.status] : counts.active + counts.expired + counts.revoked,
      counts,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private learnerOrder(
    sort: CourseLearnerSort | undefined,
    columns: { grantedAt: SQL; completedActivities: SQL; lastActivityAt: SQL },
  ): SQL[] {
    const descending = sort?.startsWith("-") ?? false;
    const direction = descending ? sql`desc` : sql`asc`;
    switch (sort?.replace(/^-/, "")) {
      case "grantedAt":
        return [sql`${columns.grantedAt} ${direction}`];
      case "lastActivityAt":
        return [sql`${columns.lastActivityAt} ${direction} nulls last`];
      case "progress":
        return [sql`${columns.completedActivities} ${direction}`];
      default:
        return descending
          ? [desc(studentFirstName), desc(studentLastName)]
          : [asc(studentFirstName), asc(studentLastName)];
    }
  }

  async listStudents(
    orgId: string,
    query: StudentsQuery,
    memberRoleKey: string,
  ): Promise<Page<StudentRecord>> {
    const filters: SQL[] = [eq(orgUsers.orgId, orgId), isStudent(memberRoleKey)];
    if (query.withoutAccessTo) {
      filters.push(
        sql`not exists (
          select 1 from ${contentAccess}
          where ${contentAccess.orgId} = ${orgUsers.orgId}
            and ${contentAccess.orgUserId} = ${orgUsers.id}
            and ${contentAccess.contentId} = ${query.withoutAccessTo}
        )`,
      );
    }
    const q = query.search?.trim();
    if (q) {
      const like = `%${q}%`;
      filters.push(
        or(ilike(studentFirstName, like), ilike(studentLastName, like), ilike(users.email, like))!,
      );
    }
    const where = and(...filters);

    const [totals] = await this.db
      .select({ total: sql<number>`count(*)` })
      .from(orgUsers)
      .innerJoin(users, eq(users.id, orgUsers.userId))
      .where(where);

    const rows = await this.db
      .select({
        ...studentProfileColumns,
        status: orgUsers.status,
        createdAt: orgUsers.createdAt,
        entitlementCount: entitlementCountExpr,
        avgProgress: avgProgressExpr,
        lastActiveAt: lastActiveExpr,
      })
      .from(orgUsers)
      .leftJoin(
        entitlements,
        and(eq(entitlements.orgId, orgUsers.orgId), eq(entitlements.orgUserId, orgUsers.id)),
      )
      .innerJoin(users, eq(users.id, orgUsers.userId))
      .leftJoin(user, eq(user.id, users.externalId))
      .where(where)
      // Group by the full composite PK (orgId, id): grouping by id alone gives
      // Postgres no functional dependency for the other students columns.
      .groupBy(
        orgUsers.orgId,
        orgUsers.id,
        orgUsers.status,
        users.id,
        users.externalId,
        users.email,
        users.firstName,
        users.lastName,
        user.image,
      )
      .orderBy(...this.resolveOrder(query.sort))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    const items = await this.itemsOf(
      orgId,
      rows.map((row) => row.id),
    );
    return {
      rows: rows.map((row) => toStudent(row, items.get(row.id) ?? [])),
      total: Number(totals?.total ?? 0),
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getStudent(orgId: string, id: string): Promise<StudentRecord | null> {
    const [row] = await this.db
      .select({
        ...studentProfileColumns,
        status: orgUsers.status,
        createdAt: orgUsers.createdAt,
        entitlementCount: entitlementCountExpr,
        avgProgress: avgProgressExpr,
        lastActiveAt: lastActiveExpr,
      })
      .from(orgUsers)
      .leftJoin(
        entitlements,
        and(eq(entitlements.orgId, orgUsers.orgId), eq(entitlements.orgUserId, orgUsers.id)),
      )
      .innerJoin(users, eq(users.id, orgUsers.userId))
      .leftJoin(user, eq(user.id, users.externalId))
      .where(and(eq(orgUsers.orgId, orgId), eq(orgUsers.id, id)))
      .groupBy(
        orgUsers.orgId,
        orgUsers.id,
        orgUsers.status,
        users.id,
        users.externalId,
        users.email,
        users.firstName,
        users.lastName,
        user.image,
      )
      .limit(1);
    if (!row) {
      return null;
    }
    const items = await this.itemsOf(orgId, [row.id]);
    return toStudent(row, items.get(row.id) ?? []);
  }

  private async itemsOf(orgId: string, orgUserIds: string[]): Promise<Map<string, StudentItem[]>> {
    const byPerson = new Map<string, StudentItem[]>();
    if (orgUserIds.length === 0) {
      return byPerson;
    }
    const rows = await this.db
      .select({
        orgUserId: roleAssignments.orgUserId,
        contentId: roleAssignments.contentId,
        contentType: roleAssignments.contentType,
      })
      .from(roleAssignments)
      .where(
        and(
          eq(roleAssignments.orgId, orgId),
          inArray(roleAssignments.orgUserId, orgUserIds),
          sql`${roleAssignments.contentId} is not null`,
        ),
      )
      .orderBy(asc(roleAssignments.createdAt));
    for (const row of rows) {
      if (row.contentId === null || row.contentType === null) {
        continue;
      }
      const items = byPerson.get(row.orgUserId) ?? [];
      items.push({ contentId: row.contentId, contentType: row.contentType });
      byPerson.set(row.orgUserId, items);
    }
    return byPerson;
  }

  // Learner record: one row per course the student holds an effective-active
  // entitlement to (mirroring the course-analytics cohort rule), with progress
  // computed over published activities the same way the course analytics read does.
  async studentAnalytics(orgId: string, id: string): Promise<StudentAnalytics | null> {
    const [exists] = await this.db
      .select({ id: orgUsers.id })
      .from(orgUsers)
      .where(and(eq(orgUsers.orgId, orgId), eq(orgUsers.id, id)));
    if (!exists) {
      return null;
    }

    const result = await this.db.execute(sql`
      with cohort_courses as (
        select distinct c.id, c.title
        from content_access ca
        join courses c on c.org_id = ca.org_id and c.id = ca.content_id
        where ca.org_id = ${orgId}
          and ca.org_user_id = ${id}
      ),
      acts as (
        select a.course_id, a.id
        from activities a
        where a.org_id = ${orgId}
          and a.course_id in (select id from cohort_courses)
          and coalesce((a.settings ->> 'published')::boolean, true)
      )
      select
        cc.id as course_id,
        cc.title,
        count(a.id)::int as total_activities,
        count(pr.id) filter (where pr.completed_at is not null)::int as completed_activities,
        min(pr.started_at) as started_at,
        max(pr.updated_at) as last_activity_at,
        (
          select prc.completed_at from progress_records prc
          where prc.org_id = ${orgId}
            and prc.org_user_id = ${id}
            and prc.target_type = 'course'
            and prc.target_id = cc.id
        ) as completed_at
      from cohort_courses cc
      left join acts a on a.course_id = cc.id
      left join progress_records pr
        on pr.org_id = ${orgId}
        and pr.org_user_id = ${id}
        and pr.target_type = 'activity'
        and pr.target_id = a.id
      group by cc.id, cc.title
      order by cc.title
    `);

    const courses: StudentCourseProgress[] = (
      result.rows as {
        course_id: string;
        title: string;
        total_activities: number;
        completed_activities: number;
        started_at: Date | string | null;
        last_activity_at: Date | string | null;
        completed_at: Date | string | null;
      }[]
    ).map((r) => {
      const total = Number(r.total_activities);
      const done = Number(r.completed_activities);
      return {
        courseId: r.course_id,
        title: r.title,
        totalActivities: total,
        completedActivities: done,
        progress: total > 0 ? Math.round(Math.min(done / total, 1) * 100) : 0,
        startedAt: r.started_at ? new Date(r.started_at).toISOString() : null,
        lastActivityAt: r.last_activity_at ? new Date(r.last_activity_at).toISOString() : null,
        completedAt: r.completed_at ? new Date(r.completed_at).toISOString() : null,
      };
    });

    const started = courses.filter((c) => c.startedAt !== null).length;
    const completed = courses.filter((c) => c.completedAt !== null).length;
    const avgProgress =
      courses.length > 0
        ? Math.round(courses.reduce((sum, c) => sum + c.progress, 0) / courses.length)
        : 0;

    return { enrolled: courses.length, started, completed, avgProgress, courses };
  }

  private resolveOrder(sort?: string): SQL[] {
    const descending = sort?.startsWith("-") ?? false;
    const field = sort ? (descending ? sort.slice(1) : sort) : "firstName";
    const dir = descending ? desc : asc;
    const nullsLast = (expr: SQL): SQL =>
      descending ? sql`${expr} desc nulls last` : sql`${expr} asc nulls last`;
    switch (field) {
      case "email":
        return [dir(users.email)];
      case "entitlementCount":
        return [dir(entitlementCountExpr)];
      case "avgProgress":
        return [dir(avgProgressExpr)];
      case "joinedAt":
        return [dir(orgUsers.createdAt)];
      case "lastActiveAt":
        return [nullsLast(lastActiveExpr)];
      case "lastName":
        return [dir(studentLastName), dir(studentFirstName)];
      case "firstName":
      default:
        return [dir(studentFirstName), dir(studentLastName)];
    }
  }

  async communityAnalytics(orgId: string, communityId: string): Promise<CommunityAnalytics | null> {
    const [community] = await this.db
      .select({ id: communities.id })
      .from(communities)
      .where(and(eq(communities.orgId, orgId), eq(communities.id, communityId)))
      .limit(1);
    if (!community) {
      return null;
    }

    const opens = grantOpens(entitlements, sql`${communityId}`, "community");
    const lapsed = and(
      eq(entitlements.orgId, orgId),
      eq(entitlements.status, "active"),
      grantExpired(entitlements.expiresAt),
      opens,
    );
    const recent = sql`now() - interval '30 days'`;

    const [
      [members],
      [lapsedGrants],
      authors,
      postsPerSpace,
      commentsPerPost,
      [sent],
      [postFlagRow],
      [commentFlagRow],
      [messageFlagRow],
      lapsedHolders,
    ] = await Promise.all([
      this.db
        .select({ count: sql<number>`cast(count(distinct ${contentAccess.orgUserId}) as int)` })
        .from(contentAccess)
        .where(and(eq(contentAccess.orgId, orgId), eq(contentAccess.contentId, communityId))),
      this.db
        .select({ count: sql<number>`cast(count(*) as int)` })
        .from(entitlements)
        .where(lapsed),
      union(
        this.db
          .select({ id: posts.orgUserId })
          .from(posts)
          .where(
            and(
              eq(posts.orgId, orgId),
              eq(posts.communityId, communityId),
              sql`${posts.createdAt} >= ${recent}`,
            ),
          ),
        this.db
          .select({ id: comments.orgUserId })
          .from(comments)
          .where(
            and(
              eq(comments.orgId, orgId),
              eq(comments.communityId, communityId),
              sql`${comments.createdAt} >= ${recent}`,
            ),
          ),
        this.db
          .select({ id: messages.orgUserId })
          .from(messages)
          .where(
            and(
              eq(messages.orgId, orgId),
              eq(messages.communityId, communityId),
              sql`${messages.createdAt} >= ${recent}`,
            ),
          ),
      ),
      this.db
        .select({
          spaceId: spaces.id,
          count: sql<number>`cast(count(${posts.id}) as int)`,
        })
        .from(spaces)
        .leftJoin(
          posts,
          and(
            eq(posts.orgId, spaces.orgId),
            eq(posts.spaceId, spaces.id),
            eq(posts.status, "published"),
          ),
        )
        .where(and(eq(spaces.orgId, orgId), eq(spaces.communityId, communityId)))
        .groupBy(spaces.id),
      this.db
        .select({
          postId: posts.id,
          count: sql<number>`cast(count(${comments.id}) as int)`,
        })
        .from(posts)
        .leftJoin(
          comments,
          and(
            eq(comments.orgId, posts.orgId),
            eq(comments.postId, posts.id),
            eq(comments.status, "published"),
          ),
        )
        .where(
          and(
            eq(posts.orgId, orgId),
            eq(posts.communityId, communityId),
            eq(posts.status, "published"),
          ),
        )
        .groupBy(posts.id),
      this.db
        .select({ count: sql<number>`cast(count(*) as int)` })
        .from(messages)
        .where(and(eq(messages.orgId, orgId), eq(messages.communityId, communityId))),
      this.db
        .select({
          raised: sql<number>`cast(count(*) as int)`,
          resolved: sql<number>`cast(count(*) filter (where ${postFlags.resolvedAt} is not null) as int)`,
        })
        .from(postFlags)
        .innerJoin(posts, and(eq(posts.orgId, postFlags.orgId), eq(posts.id, postFlags.postId)))
        .where(and(eq(postFlags.orgId, orgId), eq(posts.communityId, communityId))),
      this.db
        .select({
          raised: sql<number>`cast(count(*) as int)`,
          resolved: sql<number>`cast(count(*) filter (where ${commentFlags.resolvedAt} is not null) as int)`,
        })
        .from(commentFlags)
        .innerJoin(
          comments,
          and(eq(comments.orgId, commentFlags.orgId), eq(comments.id, commentFlags.commentId)),
        )
        .where(and(eq(commentFlags.orgId, orgId), eq(comments.communityId, communityId))),
      this.db
        .select({
          raised: sql<number>`cast(count(*) as int)`,
          resolved: sql<number>`cast(count(*) filter (where ${messageFlags.resolvedAt} is not null) as int)`,
        })
        .from(messageFlags)
        .where(and(eq(messageFlags.orgId, orgId), eq(messageFlags.communityId, communityId))),
      this.db
        .select({ orgUserId: entitlements.orgUserId })
        .from(entitlements)
        .where(lapsed)
        .groupBy(entitlements.orgUserId),
    ]);

    const holderIds = lapsedHolders.map((row) => row.orgUserId);
    const [renewed] =
      holderIds.length === 0
        ? [{ count: 0 }]
        : await this.db
            .select({ count: sql<number>`cast(count(distinct ${contentAccess.orgUserId}) as int)` })
            .from(contentAccess)
            .where(
              and(
                eq(contentAccess.orgId, orgId),
                eq(contentAccess.contentId, communityId),
                inArray(contentAccess.orgUserId, holderIds),
              ),
            );

    const raised =
      Number(postFlagRow?.raised ?? 0) +
      Number(commentFlagRow?.raised ?? 0) +
      Number(messageFlagRow?.raised ?? 0);
    const resolved =
      Number(postFlagRow?.resolved ?? 0) +
      Number(commentFlagRow?.resolved ?? 0) +
      Number(messageFlagRow?.resolved ?? 0);

    return {
      memberCount: Number(members?.count ?? 0),
      activeMembers: authors.length,
      postsPerSpace: postsPerSpace.map((row) => ({
        spaceId: row.spaceId,
        count: Number(row.count),
      })),
      commentsPerPost: commentsPerPost.map((row) => ({
        postId: row.postId,
        count: Number(row.count),
      })),
      messagesSent: Number(sent?.count ?? 0),
      flagsRaised: raised,
      flagsResolved: resolved,
      grantsLapsed: Number(lapsedGrants?.count ?? 0),
      grantsRenewed: Number(renewed?.count ?? 0),
    };
  }

  async communityMembers(
    orgId: string,
    communityId: string,
    query: CommunityMembersQuery & { excluding?: string[] },
  ): Promise<Page<OrgUserProfile> | null> {
    const [community] = await this.db
      .select({ id: communities.id })
      .from(communities)
      .where(and(eq(communities.orgId, orgId), eq(communities.id, communityId)))
      .limit(1);
    if (!community) {
      return null;
    }
    const holds = exists(
      this.db
        .select({ id: contentAccess.entitlementId })
        .from(contentAccess)
        .where(
          and(
            eq(contentAccess.orgId, orgUsers.orgId),
            eq(contentAccess.orgUserId, orgUsers.id),
            eq(contentAccess.contentId, communityId),
          ),
        ),
    );
    const filters: SQL[] = [eq(orgUsers.orgId, orgId), holds];
    if (query.notInSpace) {
      filters.push(
        sql`not exists (
          select 1 from ${spaceMembers}
          where ${spaceMembers.orgId} = ${orgUsers.orgId}
            and ${spaceMembers.orgUserId} = ${orgUsers.id}
            and ${spaceMembers.spaceId} = ${query.notInSpace}
            and ${spaceMembers.status} <> 'revoked'
        )`,
      );
    }
    if (query.excluding?.length) {
      filters.push(sql`not ${oneOf(sql`${orgUsers.id}`, query.excluding)}`);
    }
    const q = query.search?.trim();
    if (q) {
      const like = `%${q}%`;
      filters.push(
        or(ilike(studentFirstName, like), ilike(studentLastName, like), ilike(users.email, like))!,
      );
    }
    const where = and(...filters);
    const [totals] = await this.db
      .select({ total: sql<number>`count(*)` })
      .from(orgUsers)
      .innerJoin(users, eq(users.id, orgUsers.userId))
      .where(where);
    const rows = await this.db
      .select(orgUserProfileColumns)
      .from(orgUsers)
      .innerJoin(users, eq(users.id, orgUsers.userId))
      .leftJoin(user, eq(user.id, users.externalId))
      .where(where)
      .orderBy(asc(users.firstName), asc(users.lastName), asc(orgUsers.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    return {
      rows: rows.map((row) => ({ ...row, image: row.image ?? null })),
      total: Number(totals?.total ?? 0),
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async spaceRoster(
    orgId: string,
    communityId: string,
    spaceId: string,
    query: SpaceRosterQuery & { excluding: string[] },
  ): Promise<Page<SpaceRosterEntry> | null> {
    const [space] = await this.db
      .select({ id: spaces.id })
      .from(spaces)
      .where(
        and(eq(spaces.orgId, orgId), eq(spaces.id, spaceId), eq(spaces.communityId, communityId)),
      )
      .limit(1);
    if (!space) {
      return null;
    }
    const filters: SQL[] = [eq(spaceMembers.orgId, orgId), eq(spaceMembers.spaceId, spaceId)];
    if (query.status) {
      filters.push(eq(spaceMembers.status, query.status));
    }
    if (query.excluding.length > 0) {
      filters.push(sql`not ${oneOf(sql`${spaceMembers.orgUserId}`, query.excluding)}`);
    }
    const q = query.search?.trim();
    if (q) {
      const like = `%${q}%`;
      filters.push(
        or(ilike(studentFirstName, like), ilike(studentLastName, like), ilike(users.email, like))!,
      );
    }
    const where = and(...filters);
    const person = and(
      eq(orgUsers.orgId, spaceMembers.orgId),
      eq(orgUsers.id, spaceMembers.orgUserId),
    );
    const [[totals], rows] = await Promise.all([
      this.db
        .select({ total: sql<number>`count(*)` })
        .from(spaceMembers)
        .innerJoin(orgUsers, person)
        .innerJoin(users, eq(users.id, orgUsers.userId))
        .where(where),
      this.db
        .select({
          ...orgUserProfileColumns,
          placementId: spaceMembers.id,
          status: spaceMembers.status,
          source: spaceMembers.source,
          createdAt: spaceMembers.createdAt,
          updatedAt: spaceMembers.updatedAt,
        })
        .from(spaceMembers)
        .innerJoin(orgUsers, person)
        .innerJoin(users, eq(users.id, orgUsers.userId))
        .leftJoin(user, eq(user.id, users.externalId))
        .where(where)
        .orderBy(asc(spaceMembers.createdAt), asc(spaceMembers.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
    ]);
    return {
      rows: rows.map((row) => ({
        ...row,
        image: row.image ?? null,
        createdAt: new Date(row.createdAt).toISOString(),
        updatedAt: new Date(row.updatedAt).toISOString(),
      })),
      total: Number(totals?.total ?? 0),
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  eventAttendees(
    orgId: string,
    eventId: string,
    page: { page: number; pageSize: number },
  ): Promise<Page<EventAttendeeRow>> {
    return eventAttendeePage(this.db, orgId, eventId, page);
  }

  eventAnalytics(
    orgId: string,
    eventId: string,
    startsAt: Date,
  ): Promise<Omit<EventAnalytics, "capacity">> {
    return eventAnalyticsFigures(this.db, orgId, eventId, startsAt);
  }
}
translateDbErrors(DrizzleAdminRepository);
