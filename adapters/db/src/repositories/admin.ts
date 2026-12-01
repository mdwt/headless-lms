// reporting/admin — Drizzle repository.
import { and, asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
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
  CourseLearnerSort,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentPoint,
  EventAnalytics,
  EventAttendeeRow,
  LearnerGrantStatus,
  OverviewStats,
  Page,
  SpacePlacementStatus,
  SpaceRosterPage,
  SpaceRosterQuery,
  SpaceRosterRow,
  StudentAnalytics,
  StudentCourseProgress,
} from "@headless-lms/core/reporting/admin";
import { communities, courses, spaces } from "../schema/content.js";
import {
  commentFlags,
  comments,
  messageFlags,
  messages,
  postFlags,
  posts,
} from "../schema/discussion.js";
import { entitlements, spaceMembers } from "../schema/entitlements.js";
import { orgUsers } from "../schema/organizations.js";
import { progressRecords } from "../schema/progress.js";
import { contentAccess } from "../schema/reporting.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "./pg-errors.js";
import { idsParam, namedPeople, namedPerson, namedPosition } from "./people-order.js";
import { grantExpired } from "./grant-covers.js";
import { grantOpensItem } from "./reporting-access.js";
import { eventAnalyticsFigures, eventAttendeePage, upcomingEventCount } from "./event-reports.js";

function inPageOrder<T extends { id: string }>(ids: string[], rows: T[]): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}

const namedOrgUser = namedPerson(orgUsers.id);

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
        and coalesce((a.settings ->> 'published')::boolean, true)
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
        count(*)::int as enrolled,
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
        and coalesce((a.settings ->> 'published')::boolean, true)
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
    query: CourseLearnersQuery & { people?: string[] },
  ): Promise<CourseLearnersPage<CourseLearnerRow> | null> {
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
    const publishedActivities = sql`(
      select a.id from activities a
      where a.org_id = ${orgId}
        and a.course_id = ${courseId}
        and coalesce((a.settings ->> 'published')::boolean, true)
    )`;
    const completedActivities = sql<number>`(
      select count(*) from progress_records pr
      where pr.org_id = ${orgId}
        and pr.org_user_id = org_users.id
        and pr.target_type = 'activity'
        and pr.completed_at is not null
        and pr.target_id in ${publishedActivities}
    )`;
    const lastActivityAt = sql<Date | string | null>`(
      select max(pr.updated_at) from progress_records pr
      where pr.org_id = ${orgId}
        and pr.org_user_id = org_users.id
        and (
          (pr.target_type = 'activity' and pr.target_id in ${publishedActivities})
          or (pr.target_type = 'course' and pr.target_id = ${courseId})
        )
    )`;
    const completedAt = sql<Date | string | null>`(
      select pr.completed_at from progress_records pr
      where pr.org_id = ${orgId}
        and pr.org_user_id = org_users.id
        and pr.target_type = 'course'
        and pr.target_id = ${courseId}
    )`;

    const people = query.people;
    const matched = eq(orgUsers.orgId, orgId);
    const where = query.status ? and(matched, eq(learnerGrant.status, query.status)) : matched;
    const learner = and(eq(orgUsers.orgId, orgId), eq(orgUsers.id, learnerGrant.orgUserId));
    const courseProgress = this.db
      .select({
        orgUserId: progressRecords.orgUserId,
        completed:
          sql<number>`count(*) filter (where ${progressRecords.targetType} = 'activity' and ${progressRecords.completedAt} is not null)`.as(
            "completed",
          ),
        lastActivityAt: sql<Date>`max(${progressRecords.updatedAt})`.as("last_activity_at"),
      })
      .from(progressRecords)
      .where(
        and(
          eq(progressRecords.orgId, orgId),
          or(
            and(
              eq(progressRecords.targetType, "activity"),
              sql`${progressRecords.targetId} in ${publishedActivities}`,
            ),
            and(eq(progressRecords.targetType, "course"), eq(progressRecords.targetId, courseId)),
          ),
        ),
      )
      .groupBy(progressRecords.orgUserId)
      .as("course_progress");
    const sortsByProgress = /^-?(progress|lastActivityAt)$/.test(query.sort ?? "");
    const order = this.learnerOrder(query.sort, {
      grantedAt: sql`${learnerGrant.grantedAt}`,
      completedActivities: sql`coalesce(${courseProgress.completed}, 0)`,
      lastActivityAt: sql`${courseProgress.lastActivityAt}`,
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
      .select({ status: learnerGrant.status, total: sql<number>`count(*)` })
      .from(learnerGrant)
      .innerJoin(orgUsers, learner)
      .$dynamic();

    const [statusCounts, [activityCount], pageIds] = await Promise.all([
      (people ? counted.innerJoin(namedPeople(people), namedOrgUser) : counted)
        .where(matched)
        .groupBy(learnerGrant.status),
      this.db
        .select({ total: sql<number>`count(*)` })
        .from(sql`${publishedActivities} as published_activities`),
      (sortsByProgress
        ? learners().leftJoin(courseProgress, eq(courseProgress.orgUserId, orgUsers.id))
        : learners()
      )
        .where(where)
        .orderBy(...order, asc(orgUsers.id))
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
                completedActivities,
                lastActivityAt,
                completedAt,
              })
              .from(learnerGrant)
              .innerJoin(orgUsers, learner)
              .where(inArray(orgUsers.id, ids)),
          );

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
    columns: { grantedAt: SQL; completedActivities: SQL; lastActivityAt: SQL; name: SQL },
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
        return [columns.name];
    }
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

  async spaceRoster(
    orgId: string,
    communityId: string,
    spaceId: string,
    query: SpaceRosterQuery & { excluding: string[]; people?: string[] },
  ): Promise<SpaceRosterPage<SpaceRosterRow> | null> {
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
    if (query.excluding.length > 0) {
      filters.push(sql`not (${spaceMembers.orgUserId} = any(${idsParam(query.excluding)}))`);
    }
    if (query.people) {
      filters.push(sql`${spaceMembers.orgUserId} = any(${idsParam(query.people)})`);
    }
    const scope = and(...filters);
    const where = query.status ? and(scope, eq(spaceMembers.status, query.status)) : scope;
    const person = and(
      eq(orgUsers.orgId, spaceMembers.orgId),
      eq(orgUsers.id, spaceMembers.orgUserId),
    );
    const [grouped, rows] = await Promise.all([
      this.db
        .select({ status: spaceMembers.status, total: sql<number>`cast(count(*) as int)` })
        .from(spaceMembers)
        .innerJoin(orgUsers, person)
        .where(scope)
        .groupBy(spaceMembers.status),
      this.db
        .select({
          id: orgUsers.id,
          placementId: spaceMembers.id,
          status: spaceMembers.status,
          source: spaceMembers.source,
          createdAt: spaceMembers.createdAt,
          updatedAt: spaceMembers.updatedAt,
        })
        .from(spaceMembers)
        .innerJoin(orgUsers, person)
        .where(where)
        .orderBy(asc(spaceMembers.createdAt), asc(spaceMembers.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
    ]);
    const counts: Record<SpacePlacementStatus, number> = {
      requested: 0,
      invited: 0,
      active: 0,
      revoked: 0,
    };
    for (const group of grouped) {
      counts[group.status] = group.total;
    }
    return {
      rows: rows.map((row) => ({
        ...row,
        createdAt: new Date(row.createdAt).toISOString(),
        updatedAt: new Date(row.updatedAt).toISOString(),
      })),
      total: query.status
        ? counts[query.status]
        : Object.values(counts).reduce((sum, count) => sum + count, 0),
      page: query.page,
      pageSize: query.pageSize,
      counts,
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
