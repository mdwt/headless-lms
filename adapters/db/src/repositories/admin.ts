// reporting/admin — Drizzle repository.
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { parseSort } from "@headless-lms/core/schemas";
import { union } from "drizzle-orm/pg-core";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  AdminReportRepository,
  CommunityAnalytics,
  CommunityMembersQuery,
  CourseActivityEngagement,
  CourseAnalytics,
  CourseEnrollmentPoint,
  CourseLearnerRow,
  DownloadFileTotals,
  CourseLearnerSort,
  CourseLearnersQuery,
  EnrollmentPoint,
  EventAnalytics,
  EventAttendeeRow,
  EventAttendeesQuery,
  LearnerGrantStatus,
  OverviewStats,
  Page,
  StudentAnalytics,
  StudentCourseProgress,
  StudentItem,
  StudentRow as StudentRecord,
  StudentsQuery,
} from "@headless-lms/core/reporting/admin";
import {
  activities,
  communities,
  contentItems,
  courses,
  downloadAssets,
  downloads,
  spaces,
} from "../schema/content.js";
import { assets } from "../schema/assets.js";
import {
  commentFlags,
  comments,
  messageFlags,
  messages,
  postFlags,
  posts,
} from "../schema/discussion.js";
import { entitlements, spaceMembers } from "../schema/entitlements.js";
import { invites, orgUsers } from "../schema/organizations.js";
import { progressRecords } from "../schema/progress.js";
import { contentAccess } from "../schema/reporting.js";
import { roleAssignments } from "../schema/roles.js";
import type {
  DownloadAsset,
  EventAsset,
  LinkedFilesQuery,
  OrgUserStatus,
} from "@headless-lms/core/types";
import type { ReadyFile } from "@headless-lms/core/assets";
import { downloadFilePage, eventFilePage } from "./linked-files.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "./pg-errors.js";
import { idsParam, namedPeople, namedPerson, namedPosition } from "./people-order.js";
import { contentTitleOf } from "./content-title.js";
import { grantExpired } from "./grant-covers.js";
import { activityPublished } from "./activity-published.js";
import { grantOpensItem } from "./reporting-access.js";
import { eventAnalyticsFigures, eventAttendeePage, upcomingEventCount } from "./event-reports.js";

const entitlementCountExpr = sql<number>`(
  select count(*) from ${entitlements} e
  where e.org_id = org_users.org_id and e.org_user_id = org_users.id
)`;

function inPageOrder<T extends { id: string }>(ids: string[], rows: T[]): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}
function hasNoOrgRole(): SQL {
  return sql`not exists (
    select 1 from ${roleAssignments} ra
    where ra.org_id = org_users.org_id and ra.org_user_id = org_users.id and ra.content_id is null
  )`;
}

function isStudent(invitedTeam: readonly string[]): SQL {
  return invitedTeam.length > 0
    ? and(hasNoOrgRole(), sql`not (org_users.id = any(${idsParam(invitedTeam)}))`)!
    : hasNoOrgRole();
}

const namedOrgUser = namedPerson(orgUsers.id);

type LearnerSortField = CourseLearnerSort extends `-${infer F}` ? F : never;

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
      where ca.org_id = org_users.org_id and ca.org_user_id = org_users.id
    ) held
    left join activities a
      on a.org_id = org_users.org_id
      and a.course_id = held.content_id
      and ${activityPublished(sql`a.settings`)}
    left join progress_records pr
      on pr.org_id = org_users.org_id
      and pr.org_user_id = org_users.id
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
  where pr.org_id = org_users.org_id and pr.org_user_id = org_users.id
)`;

const studentColumns = {
  id: orgUsers.id,
  status: orgUsers.status,
  createdAt: orgUsers.createdAt,
  entitlementCount: entitlementCountExpr,
  avgProgress: avgProgressExpr,
  lastActiveAt: lastActiveExpr,
};

interface StudentRow {
  id: string;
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
    status: row.status,
    entitlementCount: Number(row.entitlementCount),
    avgProgress: Number(row.avgProgress),
    joinedAt: row.createdAt.toISOString(),
    lastActivityAt: row.lastActiveAt ? new Date(row.lastActiveAt).toISOString() : null,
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
      select e.org_user_id from entitlements e
      where e.org_id = ${orgId}
        and e.content_id = ${courseId}
        and e.status = 'active'
        and (e.expires_at is null or e.expires_at > now())
      union
      select e.org_user_id from entitlements e
      join bundle_items bi on bi.org_id = e.org_id and bi.bundle_id = e.bundle_id
      where e.org_id = ${orgId}
        and bi.content_id = ${courseId}
        and e.status = 'active'
        and (e.expires_at is null or e.expires_at > now())
    `;
    const publishedActivities = sql`
      select a.id, a.settings, a.seq, a.module_id
      from activities a
      where a.org_id = ${orgId}
        and a.course_id = ${courseId}
        and ${activityPublished(sql`a.settings`)}
    `;

    const summaryResult = await this.db.execute(sql`
      with cohort as (${cohort}),
      acts as (${publishedActivities}),
      per_learner as (
        select pr.org_user_id,
          count(*) filter (
            where pr.target_type = 'activity' and pr.completed_at is not null
          ) as done,
          bool_or(pr.target_type = 'course' and pr.completed_at is not null) as course_done
        from progress_records pr
        where pr.org_id = ${orgId}
          and (
            (pr.target_type = 'activity' and pr.target_id in (select id from acts))
            or (pr.target_type = 'course' and pr.target_id = ${courseId})
          )
        group by pr.org_user_id
      )
      select
        count(p.org_user_id)::int as started,
        count(*) filter (where p.course_done)::int as completed,
        coalesce(
          round(avg(least(coalesce(p.done, 0)::numeric / nullif((select count(*) from acts), 0), 1) * 100)),
          0
        )::int as avg_progress
      from cohort c
      left join per_learner p on p.org_user_id = c.org_user_id
    `);
    const summary = summaryResult.rows[0] as {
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
        coalesce(l.started, 0)::int as started,
        coalesce(l.completed, 0)::int as completed
      from activities a
      join modules m on m.org_id = a.org_id and m.id = a.module_id
      left join (
        select pr.target_id,
          count(*) as started,
          count(*) filter (where pr.completed_at is not null) as completed
        from progress_records pr
        where pr.org_id = ${orgId}
          and pr.target_type = 'activity'
          and pr.target_id = any (array(
            select ca.id from activities ca
            where ca.org_id = ${orgId} and ca.course_id = ${courseId}
          ))
          and pr.org_user_id in (select org_user_id from cohort)
        group by pr.target_id
      ) l on l.target_id = a.id
      where a.org_id = ${orgId}
        and a.course_id = ${courseId}
        and ${activityPublished(sql`a.settings`)}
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
    query: CourseLearnersQuery & { people?: string[] },
  ): Promise<Page<CourseLearnerRow> | null> {
    if (!(await this.courseExists(orgId, courseId))) {
      return null;
    }
    const learnerGrant = this.learnerGrants(orgId, courseId);
    const publishedActivities = sql`(
      select a.id from activities a
      where a.org_id = ${orgId}
        and a.course_id = ${courseId}
        and ${activityPublished(sql`a.settings`)}
    )`;
    const people = query.people;
    const matched = eq(orgUsers.orgId, orgId);
    const where = query.status ? and(matched, eq(learnerGrant.status, query.status)) : matched;
    const learner = and(eq(orgUsers.orgId, orgId), eq(orgUsers.id, learnerGrant.orgUserId));
    const courseRecord = this.db
      .select({
        orgUserId: progressRecords.orgUserId,
        completedActivities: progressRecords.completedActivities,
        lastActivityAt: progressRecords.lastActivityAt,
        completedAt: progressRecords.completedAt,
      })
      .from(progressRecords)
      .where(
        and(
          eq(progressRecords.orgId, orgId),
          eq(progressRecords.targetType, "course"),
          eq(progressRecords.targetId, courseId),
        ),
      )
      .as("course_record");
    const sort = parseSort(query.sort ?? "name");
    const sortsByProgress = sort.field === "progress" || sort.field === "lastActivityAt";
    const order = this.learnerOrder(sort, {
      grantedAt: sql`${learnerGrant.grantedAt}`,
      completedActivities: sql`coalesce(${courseRecord.completedActivities}, 0)`,
      lastActivityAt: sql`${courseRecord.lastActivityAt}`,
      name: people ? namedPosition : sql`org_users.id`,
    });
    const learners = () => {
      const base = this.db
        .with(learnerGrant)
        .select({ id: orgUsers.id })
        .from(learnerGrant)
        .innerJoin(orgUsers, learner)
        .$dynamic();
      return people ? base.innerJoin(namedPeople(people), namedOrgUser) : base;
    };
    const counted = this.db
      .with(learnerGrant)
      .select({ total: sql<number>`count(*)` })
      .from(learnerGrant)
      .innerJoin(orgUsers, learner)
      .$dynamic();
    const tiebreak = sort.direction === "desc" ? desc(orgUsers.id) : asc(orgUsers.id);

    const [[totals], [activityCount], pageIds] = await Promise.all([
      (people ? counted.innerJoin(namedPeople(people), namedOrgUser) : counted).where(where),
      this.db
        .select({ total: sql<number>`count(*)` })
        .from(sql`${publishedActivities} as published_activities`),
      (sortsByProgress
        ? learners().leftJoin(courseRecord, eq(courseRecord.orgUserId, orgUsers.id))
        : learners()
      )
        .where(where)
        .orderBy(...order, tiebreak)
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
    ]);
    const ids = pageIds.map((row) => row.id);
    const rows =
      ids.length === 0
        ? []
        : inPageOrder(
            ids,
            await this.db
              .with(learnerGrant)
              .select({
                id: orgUsers.id,
                status: learnerGrant.status,
                source: learnerGrant.source,
                grantedAt: learnerGrant.grantedAt,
                expiresAt: learnerGrant.expiresAt,
                revokedAt: learnerGrant.revokedAt,
                completedActivities: sql<number>`coalesce(${courseRecord.completedActivities}, 0)`,
                lastActivityAt: courseRecord.lastActivityAt,
                completedAt: courseRecord.completedAt,
              })
              .from(learnerGrant)
              .innerJoin(orgUsers, learner)
              .leftJoin(courseRecord, eq(courseRecord.orgUserId, orgUsers.id))
              .where(inArray(orgUsers.id, ids)),
          );

    const totalActivities = Number(activityCount?.total ?? 0);
    return {
      rows: rows.map((row) => {
        const done = Number(row.completedActivities);
        return {
          id: row.id,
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
      total: Number(totals?.total ?? 0),
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async courseLearnerCounts(
    orgId: string,
    courseId: string,
  ): Promise<Record<LearnerGrantStatus, number> | null> {
    if (!(await this.courseExists(orgId, courseId))) {
      return null;
    }
    const learnerGrant = this.learnerGrants(orgId, courseId);
    const grouped = await this.db
      .with(learnerGrant)
      .select({ status: learnerGrant.status, total: sql<number>`count(*)` })
      .from(learnerGrant)
      .groupBy(learnerGrant.status);
    const counts: Record<LearnerGrantStatus, number> = { active: 0, expired: 0, revoked: 0 };
    for (const row of grouped) {
      counts[row.status] = Number(row.total);
    }
    return counts;
  }

  async downloadAccessCount(orgId: string, downloadId: string): Promise<number | null> {
    const [download] = await this.db
      .select({ id: downloads.id })
      .from(downloads)
      .where(and(eq(downloads.orgId, orgId), eq(downloads.id, downloadId)))
      .limit(1);
    if (!download) {
      return null;
    }
    const [row] = await this.db
      .select({ total: sql<number>`count(distinct ${contentAccess.orgUserId})` })
      .from(contentAccess)
      .where(and(eq(contentAccess.orgId, orgId), eq(contentAccess.contentId, downloadId)));
    return Number(row?.total ?? 0);
  }

  async downloadFileTotals(orgId: string, downloadId: string): Promise<DownloadFileTotals | null> {
    const [download] = await this.db
      .select({ id: downloads.id })
      .from(downloads)
      .where(and(eq(downloads.orgId, orgId), eq(downloads.id, downloadId)))
      .limit(1);
    if (!download) {
      return null;
    }
    const [row] = await this.db
      .select({
        files: sql<number>`cast(count(*) as int)`,
        size: sql<number>`cast(coalesce(sum(${assets.size}), 0) as bigint)`,
      })
      .from(downloadAssets)
      .innerJoin(
        assets,
        and(eq(assets.orgId, downloadAssets.orgId), eq(assets.id, downloadAssets.assetId)),
      )
      .where(
        and(
          eq(downloadAssets.orgId, orgId),
          eq(downloadAssets.downloadId, downloadId),
          eq(assets.status, "ready"),
        ),
      );
    return { files: Number(row?.files ?? 0), size: Number(row?.size ?? 0) };
  }

  private async communityExists(orgId: string, communityId: string): Promise<boolean> {
    const [community] = await this.db
      .select({ id: communities.id })
      .from(communities)
      .where(and(eq(communities.orgId, orgId), eq(communities.id, communityId)))
      .limit(1);
    return community !== undefined;
  }

  async communitySpaceCount(orgId: string, communityId: string): Promise<number | null> {
    if (!(await this.communityExists(orgId, communityId))) {
      return null;
    }
    const [row] = await this.db
      .select({ total: sql<number>`cast(count(*) as int)` })
      .from(spaces)
      .where(and(eq(spaces.orgId, orgId), eq(spaces.communityId, communityId)));
    return Number(row?.total ?? 0);
  }

  async communityAccessCount(orgId: string, communityId: string): Promise<number | null> {
    if (!(await this.communityExists(orgId, communityId))) {
      return null;
    }
    const [row] = await this.db
      .select({ total: sql<number>`cast(count(distinct ${contentAccess.orgUserId}) as int)` })
      .from(contentAccess)
      .where(and(eq(contentAccess.orgId, orgId), eq(contentAccess.contentId, communityId)));
    return Number(row?.total ?? 0);
  }

  private learnerGrants(orgId: string, courseId: string) {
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
    return this.db.$with("learner_grant").as(
      this.db
        .selectDistinctOn([entitlements.orgUserId], {
          orgUserId: entitlements.orgUserId,
          status: grantStatus.as("grant_status"),
          source: entitlements.source,
          grantedAt: entitlements.grantedAt,
          expiresAt: entitlements.expiresAt,
          revokedAt: entitlements.revokedAt,
        })
        .from(entitlements)
        .where(and(eq(entitlements.orgId, orgId), grantOpensItem(orgId, courseId, "course")))
        .orderBy(
          entitlements.orgUserId,
          grantRank,
          sql`${entitlements.expiresAt} desc nulls first`,
          desc(entitlements.grantedAt),
        ),
    );
  }

  private learnerOrder(
    sort: ReturnType<typeof parseSort<LearnerSortField>>,
    columns: { grantedAt: SQL; completedActivities: SQL; lastActivityAt: SQL; name: SQL },
  ): SQL[] {
    const direction = sort.direction === "desc" ? sql`desc` : sql`asc`;
    switch (sort.field) {
      case "grantedAt":
        return [sql`${columns.grantedAt} ${direction}`];
      case "lastActivityAt":
        return [sql`${columns.lastActivityAt} ${direction} nulls last`];
      case "progress":
        return [sql`${columns.completedActivities} ${direction}`];
      default:
        return [columns.name];
    }
  }

  async listStudents(
    orgId: string,
    query: StudentsQuery & { people?: string[]; invitedTeam?: string[] },
  ): Promise<Page<StudentRecord> | null> {
    const filters: SQL[] = [eq(orgUsers.orgId, orgId), isStudent(query.invitedTeam ?? [])];
    if (query.withoutAccessTo) {
      const [product] = await this.db
        .select({ id: contentItems.id })
        .from(contentItems)
        .where(and(eq(contentItems.orgId, orgId), eq(contentItems.id, query.withoutAccessTo)))
        .limit(1);
      if (!product) {
        return null;
      }
      filters.push(
        sql`not exists (
          select 1 from ${contentAccess}
          where ${contentAccess.orgId} = org_users.org_id
            and ${contentAccess.orgUserId} = org_users.id
            and ${contentAccess.contentId} = ${query.withoutAccessTo}
        )`,
      );
    }
    const where = and(...filters);
    const counted = this.db
      .select({ total: sql<number>`count(*)` })
      .from(orgUsers)
      .$dynamic();
    const [[totals], pageIds] = await Promise.all([
      (query.people ? counted.innerJoin(namedPeople(query.people), namedOrgUser) : counted).where(
        where,
      ),
      this.studentPageIds(orgId, where, query),
    ]);
    const ids = pageIds.map((row) => row.id);
    const rows =
      ids.length === 0
        ? []
        : inPageOrder(
            ids,
            await this.db
              .select(studentColumns)
              .from(orgUsers)
              .where(and(eq(orgUsers.orgId, orgId), inArray(orgUsers.id, ids))),
          );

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

  async listTeamInviteEmails(orgId: string, memberRoleKey: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ email: invites.email })
      .from(invites)
      .where(
        and(
          eq(invites.orgId, orgId),
          eq(invites.status, "pending"),
          sql`${invites.roleKey} <> ${memberRoleKey}`,
        ),
      );
    return rows.map((row) => row.email);
  }

  async getStudent(orgId: string, id: string): Promise<StudentRecord | null> {
    const [row] = await this.db
      .select(studentColumns)
      .from(orgUsers)
      .where(and(eq(orgUsers.orgId, orgId), eq(orgUsers.id, id)))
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
        title: contentTitleOf(sql`role_assignments.org_id`, sql`role_assignments.content_id`),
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
      items.push({ contentId: row.contentId, contentType: row.contentType, title: row.title });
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
          and ${activityPublished(sql`a.settings`)}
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

  private async studentPageIds(
    orgId: string,
    where: SQL | undefined,
    query: StudentsQuery & { people?: string[] },
  ): Promise<{ id: string }[]> {
    const { field, direction: way } = parseSort(query.sort ?? "name");
    const direction = way === "desc" ? sql`desc` : sql`asc`;
    const tiebreak = way === "desc" ? desc(orgUsers.id) : asc(orgUsers.id);
    const page = { limit: query.pageSize, offset: (query.page - 1) * query.pageSize };
    const people = query.people;
    const base = () => {
      const ids = this.db.select({ id: orgUsers.id }).from(orgUsers).$dynamic();
      return people ? ids.innerJoin(namedPeople(people), namedOrgUser) : ids;
    };
    if (field === "avgProgress") {
      const held = this.db
        .selectDistinct({ orgUserId: contentAccess.orgUserId, courseId: contentAccess.contentId })
        .from(contentAccess)
        .innerJoin(
          courses,
          and(eq(courses.orgId, contentAccess.orgId), eq(courses.id, contentAccess.contentId)),
        )
        .where(eq(contentAccess.orgId, orgId))
        .as("held");
      const published = activityPublished(activities.settings);
      const lessons = this.db
        .select({
          courseId: activities.courseId,
          total: sql<number>`count(*)`.as("total"),
        })
        .from(activities)
        .where(and(eq(activities.orgId, orgId), published))
        .groupBy(activities.courseId)
        .as("lessons");
      const completed = this.db
        .select({
          orgUserId: progressRecords.orgUserId,
          courseId: activities.courseId,
          done: sql<number>`count(*)`.as("done"),
        })
        .from(progressRecords)
        .innerJoin(
          activities,
          and(
            eq(activities.orgId, progressRecords.orgId),
            eq(activities.id, progressRecords.targetId),
          ),
        )
        .where(
          and(
            eq(progressRecords.orgId, orgId),
            eq(progressRecords.targetType, "activity"),
            sql`${progressRecords.completedAt} is not null`,
            published,
          ),
        )
        .groupBy(progressRecords.orgUserId, activities.courseId)
        .as("completed");
      const perCourse = this.db
        .select({
          orgUserId: held.orgUserId,
          progress: sql<number>`case
            when coalesce(${lessons.total}, 0) = 0 then 0
            else round(least(coalesce(${completed.done}, 0)::numeric / ${lessons.total}, 1) * 100)
          end`.as("progress"),
        })
        .from(held)
        .leftJoin(lessons, eq(lessons.courseId, held.courseId))
        .leftJoin(
          completed,
          and(eq(completed.orgUserId, held.orgUserId), eq(completed.courseId, held.courseId)),
        )
        .as("per_course");
      const studentProgress = this.db
        .select({
          orgUserId: perCourse.orgUserId,
          avgProgress: sql<number>`round(avg(${perCourse.progress}))`.as("avg_progress"),
        })
        .from(perCourse)
        .groupBy(perCourse.orgUserId)
        .as("student_progress");
      return base()
        .leftJoin(studentProgress, eq(studentProgress.orgUserId, orgUsers.id))
        .where(where)
        .orderBy(sql`coalesce(${studentProgress.avgProgress}, 0) ${direction}`, tiebreak)
        .limit(page.limit)
        .offset(page.offset);
    }
    if (field === "lastActivityAt") {
      const lastActive = this.db
        .select({
          orgUserId: progressRecords.orgUserId,
          lastActiveAt: sql<Date>`max(${progressRecords.updatedAt})`.as("last_active_at"),
        })
        .from(progressRecords)
        .where(eq(progressRecords.orgId, orgId))
        .groupBy(progressRecords.orgUserId)
        .as("last_active");
      return base()
        .leftJoin(lastActive, eq(lastActive.orgUserId, orgUsers.id))
        .where(where)
        .orderBy(sql`${lastActive.lastActiveAt} ${direction} nulls last`, tiebreak)
        .limit(page.limit)
        .offset(page.offset);
    }
    if (field === "entitlementCount") {
      const held = this.db
        .select({
          orgUserId: entitlements.orgUserId,
          total: sql<number>`count(*)`.as("total"),
        })
        .from(entitlements)
        .where(eq(entitlements.orgId, orgId))
        .groupBy(entitlements.orgUserId)
        .as("grant_count");
      return base()
        .leftJoin(held, eq(held.orgUserId, orgUsers.id))
        .where(where)
        .orderBy(sql`coalesce(${held.total}, 0) ${direction}`, tiebreak)
        .limit(page.limit)
        .offset(page.offset);
    }
    const order =
      field === "joinedAt"
        ? sql`${orgUsers.createdAt} ${direction}`
        : people
          ? namedPosition
          : sql`org_users.id`;
    return base().where(where).orderBy(order, tiebreak).limit(page.limit).offset(page.offset);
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

    const opens = grantOpensItem(orgId, communityId, "community");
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

  async spaceInCommunity(orgId: string, communityId: string, spaceId: string): Promise<boolean> {
    const [space] = await this.db
      .select({ id: spaces.id })
      .from(spaces)
      .where(
        and(eq(spaces.orgId, orgId), eq(spaces.id, spaceId), eq(spaces.communityId, communityId)),
      )
      .limit(1);
    return space !== undefined;
  }

  async communityMembers(
    orgId: string,
    communityId: string,
    query: CommunityMembersQuery & { excluding?: string[]; people: string[] },
  ): Promise<Page<string> | null> {
    const [community] = await this.db
      .select({ id: communities.id })
      .from(communities)
      .where(and(eq(communities.orgId, orgId), eq(communities.id, communityId)))
      .limit(1);
    if (!community) {
      return null;
    }
    const holds = sql`exists (
      select 1 from ${contentAccess}
      where ${contentAccess.orgId} = org_users.org_id
        and ${contentAccess.orgUserId} = org_users.id
        and ${contentAccess.contentId} = ${communityId}
    )`;
    const filters: SQL[] = [eq(orgUsers.orgId, orgId), holds];
    if (query.notInSpace) {
      filters.push(
        sql`not exists (
          select 1 from ${spaceMembers}
          where ${spaceMembers.orgId} = org_users.org_id
            and ${spaceMembers.orgUserId} = org_users.id
            and ${spaceMembers.spaceId} = ${query.notInSpace}
            and ${spaceMembers.status} <> 'revoked'
        )`,
      );
    }
    if (query.excluding?.length) {
      filters.push(sql`not (org_users.id = any(${idsParam(query.excluding)}))`);
    }
    const where = and(...filters);
    const [[totals], rows] = await Promise.all([
      this.db
        .select({ total: sql<number>`count(*)` })
        .from(orgUsers)
        .innerJoin(namedPeople(query.people), namedOrgUser)
        .where(where),
      this.db
        .select({ id: orgUsers.id })
        .from(orgUsers)
        .innerJoin(namedPeople(query.people), namedOrgUser)
        .where(where)
        .orderBy(namedPosition)
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
    ]);
    return {
      rows: rows.map((row) => row.id),
      total: Number(totals?.total ?? 0),
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  eventAttendees(
    orgId: string,
    eventId: string,
    query: EventAttendeesQuery & { people?: string[] },
  ): Promise<Page<EventAttendeeRow>> {
    return eventAttendeePage(this.db, orgId, eventId, query, query);
  }

  downloadFiles(
    orgId: string,
    downloadId: string,
    query: LinkedFilesQuery,
  ): Promise<Page<DownloadAsset & ReadyFile> | null> {
    return downloadFilePage(this.db, orgId, downloadId, query);
  }

  eventFiles(
    orgId: string,
    eventId: string,
    query: LinkedFilesQuery,
  ): Promise<Page<EventAsset & ReadyFile>> {
    return eventFilePage(this.db, orgId, eventId, query);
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
