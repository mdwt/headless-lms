// reporting/admin — Drizzle repository.
import { and, eq, inArray, sql } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  AdminReportRepository,
  CommunityAnalytics,
  CourseActivityEngagement,
  CourseAnalytics,
  CourseEnrollmentPoint,
  CourseLearner,
  CourseLearnersQuery,
  DownloadFileTotals,
  EnrollmentPoint,
  EntitlementOverviewRecord,
  EntitlementOverviewRepoQuery,
  EventAnalytics,
  LearnerGrantStatus,
  OverviewStats,
  Page,
  StudentAnalytics,
  StudentCourseProgress,
} from "@headless-lms/core/reporting/admin";
import { communities, courses, downloadAssets, downloads, spaces } from "../schema/content.js";
import { assets } from "../schema/assets.js";
import {
  commentFlags,
  comments,
  messageFlags,
  messages,
  postFlags,
  posts,
} from "../schema/discussion.js";
import { entitlements } from "../schema/entitlements.js";
import { orgUsers } from "../schema/organizations.js";
import { contentAccess } from "../schema/reporting.js";
import type { DownloadAsset, EventAsset, LinkedFilesQuery } from "@headless-lms/core/types";
import type { ReadyFile } from "@headless-lms/core/assets";
import { downloadFilePage, eventFilePage } from "./linked-files.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "./pg-errors.js";
import { grantExpired } from "./grant-covers.js";
import { activityPublished } from "./activity-published.js";
import { grantOpensItem } from "./reporting-access.js";
import { eventAnalyticsFigures, upcomingEventCount } from "./event-reports.js";
import { courseLearnerPage, learnerGrantRows } from "./course-learners.js";
import { entitlementOverview } from "./entitlement-overview.js";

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

  async courseLearnerCounts(
    orgId: string,
    courseId: string,
  ): Promise<Record<LearnerGrantStatus, number> | null> {
    if (!(await this.courseExists(orgId, courseId))) {
      return null;
    }
    const grouped = await this.db.execute<{ status: LearnerGrantStatus; total: string | number }>(
      sql`select lg.grant_status as status, count(*) as total
        from (${learnerGrantRows(orgId, courseId)}) lg
        group by lg.grant_status`,
    );
    const counts: Record<LearnerGrantStatus, number> = { active: 0, expired: 0, revoked: 0 };
    for (const row of grouped.rows) {
      counts[row.status] = Number(row.total);
    }
    return counts;
  }

  courseLearners(
    orgId: string,
    courseId: string,
    query: CourseLearnersQuery,
  ): Promise<Page<CourseLearner> | null> {
    return courseLearnerPage(this.db, orgId, courseId, query);
  }

  entitlements(
    orgId: string,
    query: EntitlementOverviewRepoQuery,
  ): Promise<Page<EntitlementOverviewRecord>> {
    return entitlementOverview(this.db, orgId, query);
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
