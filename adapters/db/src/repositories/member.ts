// member — Drizzle read repo (implements the reporting/member outbound port).
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  DirectoryQuery,
  EventAttendeeRow,
  EventReader,
  MemberCourseRow,
  MemberDownloadRow,
  MemberEventAttendeesQuery,
  MemberReportRepository,
  MemberSummary,
} from "@headless-lms/core/reporting/member";
import type {
  EventAsset,
  LinkedFilesQuery,
  MemberCoursesQuery,
  MemberDownloadsQuery,
  MemberEventsQuery,
  Page,
} from "@headless-lms/core/types";
import type { ReadyFile } from "@headless-lms/core/assets";
import { parseSort } from "@headless-lms/core/schemas";
import type { EventFaces } from "@headless-lms/core/reporting/events";
import { spaces } from "../schema/content.js";
import { spaceMembers } from "../schema/entitlements.js";
import { orgUsers } from "../schema/organizations.js";
import { contentAccess } from "../schema/reporting.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "./pg-errors.js";
import { contains } from "./contains.js";
import { namedPeople, namedPerson, namedPosition } from "./people-order.js";
import { oneOf } from "./grant-covers.js";
import { activityPublished } from "./activity-published.js";
import { communityMember, communityPublished } from "./reporting-access.js";
import {
  directEventGrantIds,
  eventAttendeePage,
  eventFacesFor,
  memberEventIds,
} from "./event-reports.js";
import { eventFilePage } from "./linked-files.js";

function heldContent(orgId: string, orgUserId: string): SQL {
  return sql`
    select distinct ca.content_id as id from content_access ca
    where ca.org_id = ${orgId} and ca.org_user_id = ${orgUserId}
  `;
}

function heldCourses(orgId: string, orgUserId: string, search?: string): SQL {
  return sql`
    select c.id, c.title, c.category, c.created_at, c.updated_at,
      coalesce(t.total, 0)::int as total_activities,
      coalesce(t.completed, 0)::int as completed_activities,
      coalesce(t.in_progress, 0)::int as in_progress_activities,
      cr.last_activity_at
    from (${heldContent(orgId, orgUserId)}) h
    join courses c on c.org_id = ${orgId} and c.id = h.id and c.status = 'published'
    left join lateral (
      select count(*) as total,
        count(p.id) filter (where p.completed_at is not null) as completed,
        count(p.id) filter (where p.completed_at is null) as in_progress
      from activities a
      left join progress_records p on p.org_id = a.org_id and p.org_user_id = ${orgUserId}
        and p.target_type = 'activity' and p.target_id = a.id
      where a.org_id = c.org_id and a.course_id = c.id
        and ${activityPublished(sql`a.settings`)}
    ) t on true
    left join progress_records cr on cr.org_id = c.org_id and cr.org_user_id = ${orgUserId}
      and cr.target_type = 'course' and cr.target_id = c.id
    where ${search ? sql`(${contains(sql`c.title`, search)} or ${contains(sql`c.category`, search)})` : sql`true`}
  `;
}

const PROGRESS_STATES = {
  not_started: sql`l.completed_activities = 0 and l.in_progress_activities = 0`,
  completed: sql`l.total_activities > 0 and l.completed_activities >= l.total_activities`,
  in_progress: sql`(l.completed_activities > 0 or l.in_progress_activities > 0)
    and not (l.total_activities > 0 and l.completed_activities >= l.total_activities)`,
} as const;

export class DrizzleMemberRepository implements MemberReportRepository {
  constructor(
    private readonly db: NodePgDatabase,
    private readonly logger: Logger = noopLogger,
  ) {}

  async directory(
    orgId: string,
    communityId: string,
    query: DirectoryQuery & { people: string[] },
    readerIds: string[],
  ): Promise<Page<string>> {
    const people = namedPeople(query.people);
    const where = and(
      eq(orgUsers.orgId, orgId),
      communityMember(sql`${orgUsers.orgId}`, sql`${orgUsers.id}`, sql`${communityId}`, readerIds),
    );
    const [rows, [{ total } = { total: 0 }]] = await Promise.all([
      this.db
        .select({ id: orgUsers.id })
        .from(orgUsers)
        .innerJoin(people, namedPerson(orgUsers.id))
        .where(where)
        .orderBy(namedPosition)
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ total: sql<number>`cast(count(*) as int)` })
        .from(orgUsers)
        .innerJoin(people, namedPerson(orgUsers.id))
        .where(where),
    ]);
    return { rows: rows.map((row) => row.id), total, page: query.page, pageSize: query.pageSize };
  }

  eventAttendees(
    orgId: string,
    eventId: string,
    query: MemberEventAttendeesQuery & { people?: string[] },
  ): Promise<Page<EventAttendeeRow>> {
    return eventAttendeePage(this.db, orgId, eventId, query, query);
  }

  eventFiles(
    orgId: string,
    eventId: string,
    query: LinkedFilesQuery,
  ): Promise<Page<EventAsset & ReadyFile>> {
    return eventFilePage(this.db, orgId, eventId, query);
  }

  eventFaces(
    orgId: string,
    eventIds: string[],
    limit: number,
  ): Promise<Record<string, EventFaces>> {
    return eventFacesFor(this.db, orgId, eventIds, limit);
  }

  directEventGrants(orgId: string, orgUserId: string, eventIds: string[]): Promise<string[]> {
    return directEventGrantIds(this.db, orgId, orgUserId, eventIds);
  }

  events(
    orgId: string,
    query: MemberEventsQuery,
    reader: EventReader,
    now: Date,
  ): Promise<Page<string>> {
    return memberEventIds(this.db, orgId, query, reader, now);
  }

  async courses(
    orgId: string,
    orgUserId: string,
    query: MemberCoursesQuery,
  ): Promise<Page<MemberCourseRow>> {
    const listed = heldCourses(orgId, orgUserId, query.search?.trim());
    const progress = query.progress ? PROGRESS_STATES[query.progress] : sql`true`;
    const { field, direction } = parseSort(query.sort ?? "-lastActivityAt");
    const dir = sql.raw(direction);
    const order = {
      title: sql`l.title ${dir}`,
      category: sql`l.category ${dir}`,
      progress: sql`case when l.total_activities = 0 then 0
        else (l.completed_activities + 0.5 * l.in_progress_activities) / l.total_activities end ${dir}`,
      lastActivityAt: sql`l.last_activity_at ${dir} nulls last`,
      createdAt: sql`l.created_at ${dir}`,
      updatedAt: sql`l.updated_at ${dir}`,
    }[field];
    const [rows, totals] = await Promise.all([
      this.db.execute(sql`
        with l as (${listed})
        select l.id, l.total_activities, l.completed_activities, l.in_progress_activities
        from l where ${progress}
        order by ${order}, l.id ${dir}
        limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}
      `),
      this.db.execute(
        sql`with l as (${listed}) select count(*)::int as total from l where ${progress}`,
      ),
    ]);
    return {
      rows: (
        rows.rows as {
          id: string;
          total_activities: number;
          completed_activities: number;
          in_progress_activities: number;
        }[]
      ).map((row) => ({
        id: row.id,
        totalActivities: Number(row.total_activities),
        completedActivities: Number(row.completed_activities),
        inProgressActivities: Number(row.in_progress_activities),
      })),
      total: Number((totals.rows[0] as { total: number } | undefined)?.total ?? 0),
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async summary(orgId: string, orgUserId: string): Promise<MemberSummary> {
    const result = await this.db.execute(sql`
      with l as (${heldCourses(orgId, orgUserId)})
      select
        count(*) filter (where ${PROGRESS_STATES.not_started})::int as not_started,
        count(*) filter (where ${PROGRESS_STATES.in_progress})::int as in_progress,
        count(*) filter (where ${PROGRESS_STATES.completed})::int as completed,
        coalesce(sum(l.completed_activities), 0)::int as completed_lessons
      from l
    `);
    const row = result.rows[0] as
      | { not_started: number; in_progress: number; completed: number; completed_lessons: number }
      | undefined;
    return {
      courses: {
        notStarted: Number(row?.not_started ?? 0),
        inProgress: Number(row?.in_progress ?? 0),
        completed: Number(row?.completed ?? 0),
      },
      lessons: { completed: Number(row?.completed_lessons ?? 0) },
    };
  }

  async downloads(
    orgId: string,
    orgUserId: string,
    query: MemberDownloadsQuery,
  ): Promise<Page<MemberDownloadRow>> {
    const search = query.search?.trim();
    const listed = sql`
      select d.id, d.title, d.category, d.created_at, d.updated_at,
        (
          select count(*) from download_assets da
          join assets f on f.org_id = da.org_id and f.id = da.asset_id and f.status = 'ready'
          where da.org_id = d.org_id and da.download_id = d.id
        )::int as file_count
      from (${heldContent(orgId, orgUserId)}) h
      join downloads d on d.org_id = ${orgId} and d.id = h.id and d.status = 'published'
      where ${search ? sql`(${contains(sql`d.title`, search)} or ${contains(sql`d.category`, search)})` : sql`true`}
    `;
    const { field, direction } = parseSort(query.sort ?? "title");
    const dir = sql.raw(direction);
    const order = {
      title: sql`l.title ${dir}`,
      category: sql`l.category ${dir}`,
      createdAt: sql`l.created_at ${dir}`,
      updatedAt: sql`l.updated_at ${dir}`,
    }[field];
    const [rows, totals] = await Promise.all([
      this.db.execute(sql`
        with l as (${listed})
        select l.id, l.file_count from l
        order by ${order}, l.id ${dir}
        limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}
      `),
      this.db.execute(sql`with l as (${listed}) select count(*)::int as total from l`),
    ]);
    return {
      rows: (rows.rows as { id: string; file_count: number }[]).map((row) => ({
        id: row.id,
        fileCount: Number(row.file_count),
      })),
      total: Number((totals.rows[0] as { total: number } | undefined)?.total ?? 0),
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async spaceMemberCounts(
    orgId: string,
    communityId: string,
    excluding: string[],
  ): Promise<Record<string, number>> {
    const holders = this.db.$with("holders").as(
      this.db
        .selectDistinct({ orgUserId: contentAccess.orgUserId })
        .from(contentAccess)
        .where(
          and(
            eq(contentAccess.orgId, orgId),
            eq(contentAccess.contentId, communityId),
            communityPublished(sql`${orgId}`, sql`${communityId}`),
          ),
        ),
    );
    const seated = this.db.$with("seated").as(
      this.db
        .select({
          spaceId: spaceMembers.spaceId,
          count: sql<number>`cast(count(*) as int)`.as("count"),
        })
        .from(spaceMembers)
        .innerJoin(holders, eq(holders.orgUserId, spaceMembers.orgUserId))
        .where(
          and(
            eq(spaceMembers.orgId, orgId),
            eq(spaceMembers.communityId, communityId),
            eq(spaceMembers.status, "active"),
            excluding.length > 0
              ? sql`not ${oneOf(sql`${spaceMembers.orgUserId}`, excluding)}`
              : undefined,
          ),
        )
        .groupBy(spaceMembers.spaceId),
    );
    const rows = await this.db
      .with(holders, seated)
      .select({
        spaceId: spaces.id,
        count: sql<number>`case when ${spaces.accessRule} = 'all_members' then (select cast(count(*) as int) from ${holders}) else coalesce(${sql.identifier("seated")}.${sql.identifier("count")}, 0) end`,
      })
      .from(spaces)
      .leftJoin(seated, eq(seated.spaceId, spaces.id))
      .where(and(eq(spaces.orgId, orgId), eq(spaces.communityId, communityId)));
    return Object.fromEntries(rows.map((row) => [row.spaceId, Number(row.count)]));
  }
}
translateDbErrors(DrizzleMemberRepository);
