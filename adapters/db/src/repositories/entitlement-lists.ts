import { sql, type SQL } from "drizzle-orm";
import { parseSort } from "@headless-lms/core/schemas";
import type {
  CourseLearner,
  AttendeesPageQuery,
  CourseLearnersQuery,
  EventAttendeePerson,
  GrantListRow,
  GrantsQuery,
  SpaceMembersQuery,
} from "@headless-lms/core/entitlements";
import type { ReadScope } from "@headless-lms/core/organizations";
import type {
  Entitlement,
  EventAttendeeSource,
  OrgUserProfile,
  Page,
  SpaceMember,
  SpaceMemberStatus,
} from "@headless-lms/core/types";
import type { DbExecutor } from "../client.js";
import { entitlements } from "../schema/entitlements.js";
import { grantExpired } from "./grant-covers.js";
import { grantOpensItem } from "./reporting-access.js";
import { opensEverySpaceOf } from "./role-holding.js";
import { activityPublished } from "./activity-published.js";
import { ATTENDEE_SOURCE, attendance } from "./event-reports.js";
import { containsPattern } from "./contains.js";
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

type AttendeeRecord = PersonRow & {
  id: string;
  source: EventAttendeeSource;
  granted_at: Date | string;
};

export async function eventAttendeePersonPage(
  db: DbExecutor,
  orgId: string,
  eventId: string,
  query: AttendeesPageQuery,
): Promise<Page<EventAttendeePerson> | null> {
  const { field, direction } = query.sort;
  const way = direction === "desc" ? sql`desc` : sql`asc`;
  const id = sql`listed.id`;
  const page = await listPage<AttendeeRecord>(db, {
    with: sql`a as (${attendance(orgId, [eventId])})`,
    listed: sql`
      select a.org_user_id as id, ${ATTENDEE_SOURCE} as source,
        coalesce(a.direct_at, a.any_at) as granted_at,
        ${personColumns(ou)}
      from a
      join org_users ou on ou.org_id = ${orgId} and ou.id = a.org_user_id
      ${personJoin(orgId, ou)}`,
    where: personSearch(query.search, query.searchBy),
    order:
      field === "grantedAt"
        ? sql`listed.granted_at ${way}, ${id} ${way}`
        : personOrder(field, direction, id),
    page: query.page,
    pageSize: query.pageSize,
    head: sql`exists (select 1 from events e where e.org_id = ${orgId} and e.id = ${eventId}) as found`,
  });
  if (page.head.found !== true) {
    return null;
  }
  return {
    rows: page.rows.map((row) => ({
      orgUserId: row.id,
      source: row.source,
      grantedAt: new Date(row.granted_at),
      profile: profileFrom(row.id, row),
    })),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

type SpaceMemberRecord = PersonRow & {
  org_id: string;
  id: string;
  community_id: string;
  space_id: string;
  org_user_id: string;
  status: SpaceMemberStatus;
  source: SpaceMember["source"];
  created_at: Date | string;
  updated_at: Date | string;
};

export async function spaceMemberPersonPage(
  db: DbExecutor,
  orgId: string,
  spaceId: string,
  query: SpaceMembersQuery,
): Promise<Page<SpaceMember & { profile: OrgUserProfile }>> {
  const { field, direction } = query.sort;
  const way = direction === "desc" ? sql`desc` : sql`asc`;
  const id = sql`listed.id`;
  const order = (() => {
    switch (field) {
      case "name":
      case "email":
        return personOrder(field, direction, id);
      case "status":
        return sql`listed.status ${way}, listed.created_at ${way}, ${id} ${way}`;
      default:
        return sql`listed.created_at ${way}, ${id} ${way}`;
    }
  })();
  const page = await listPage<SpaceMemberRecord>(db, {
    listed: sql`
      select sm.org_id, sm.id, sm.community_id, sm.space_id, sm.org_user_id, sm.status, sm.source,
        sm.created_at, sm.updated_at,
        ${personColumns(ou)}
      from space_members sm
      join org_users ou on ou.org_id = sm.org_id and ou.id = sm.org_user_id
      ${personJoin(orgId, ou)}
      where sm.org_id = ${orgId} and sm.space_id = ${spaceId}
        ${query.statuses ? sql`and sm.status = any(${sql.param(query.statuses)}::text[])` : sql``}
        and not ${opensEverySpaceOf(ou, query.communityId, query.openers)}`,
    where: personSearch(query.search, query.searchBy),
    order,
    page: query.page,
    pageSize: query.pageSize,
  });
  return {
    rows: page.rows.map((row) => ({
      orgId: row.org_id,
      id: row.id,
      communityId: row.community_id,
      spaceId: row.space_id,
      orgUserId: row.org_user_id,
      status: row.status,
      source: row.source,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
      profile: profileFrom(row.org_user_id, row),
    })),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

type GrantRecord = PersonRow & {
  org_id: string;
  id: string;
  org_user_id: string;
  bundle_id: string | null;
  content_id: string | null;
  status: Entitlement["status"];
  source: string;
  granted_at: Date | string;
  expires_at: Date | string | null;
  revoked_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  target_type: GrantListRow["target"]["type"];
  target_id: string;
  target_title: string;
};

const targetType = sql`case when b.id is not null then 'bundle' else ci.type::text end`;

function readableTarget(scope: ReadScope): SQL {
  const of = (type: keyof Omit<ReadScope, "bundle">) =>
    sql`when ${type} then ${scope[type].org} or e.content_id = any(${sql.param(scope[type].content)}::text[])`;
  return sql`case ${targetType}
    when 'bundle' then ${scope.bundle}
    ${of("course")} ${of("download")} ${of("community")} ${of("event")}
    else false end`;
}

function dateOrNull(value: Date | string | null): Date | null {
  return value === null ? null : new Date(value);
}

export async function grantPersonPage(
  db: DbExecutor,
  orgId: string,
  query: GrantsQuery,
): Promise<Page<GrantListRow>> {
  const { field, direction } = parseSort(query.sort ?? "-grantedAt");
  const way = direction === "desc" ? sql`desc` : sql`asc`;
  const id = sql`listed.id`;
  const filters: SQL[] = [sql`e.org_id = ${orgId}`];
  if (query.status) {
    filters.push(sql`(case
      when e.status = 'revoked' then 'revoked'
      when e.expires_at is not null and e.expires_at <= now() then 'expired'
      else 'active' end) = any(${sql.param(query.status)}::text[])`);
  }
  if (query.source) {
    filters.push(sql`e.source = any(${sql.param(query.source)}::text[])`);
  }
  if (query.orgUserId) {
    filters.push(sql`e.org_user_id = ${query.orgUserId}`);
  }
  if (query.contentId) {
    filters.push(sql`e.content_id = ${query.contentId}`);
  }
  if (query.bundleId) {
    filters.push(sql`e.bundle_id = ${query.bundleId}`);
  }
  if (query.type) {
    filters.push(sql`ci.type = ${query.type}`);
  }
  const term = query.search?.trim();
  const people = query.people ? personSearch(term, "admin") : undefined;
  const titled = term
    ? sql`(listed.target_readable and listed.target_title ilike ${containsPattern(term)} escape '\\')`
    : undefined;
  const search = titled ? (people ? sql`(${people} or ${titled})` : titled) : undefined;
  const order = (() => {
    switch (field) {
      case "name":
      case "email":
        return query.people ? personOrder(field, direction, id) : sql`${id} ${way}`;
      case "title":
        return sql`case when listed.target_readable then lower(listed.target_title) end ${way} nulls last,
          case when listed.target_readable then listed.target_id end ${way} nulls last, ${id} ${way}`;
      case "status":
        return sql`listed.derived_status ${way}, ${id} ${way}`;
      case "expiresAt":
        return sql`listed.expires_at ${way}, ${id} ${way}`;
      case "source":
        return sql`listed.source ${way}, ${id} ${way}`;
      default:
        return sql`listed.granted_at ${way}, ${id} ${way}`;
    }
  })();
  const page = await listPage<GrantRecord>(db, {
    listed: sql`
      select e.org_id, e.id, e.org_user_id, e.bundle_id, e.content_id, e.status, e.source,
        e.granted_at, e.expires_at, e.revoked_at, e.created_at, e.updated_at,
        case
          when e.status = 'revoked' then 'revoked'
          when e.expires_at is not null and e.expires_at <= now() then 'expired'
          else 'active'
        end as derived_status,
        ${targetType} as target_type, coalesce(e.content_id, e.bundle_id) as target_id,
        coalesce(b.name, c.title, d.title, cm.title, ev.title, '') as target_title,
        ${readableTarget(query.readable)} as target_readable,
        ${personColumns(ou)}
      from entitlements e
      left join content_items ci on ci.org_id = e.org_id and ci.id = e.content_id
      left join courses c on c.org_id = ci.org_id and c.id = ci.id
      left join downloads d on d.org_id = ci.org_id and d.id = ci.id
      left join communities cm on cm.org_id = ci.org_id and cm.id = ci.id
      left join events ev on ev.org_id = ci.org_id and ev.id = ci.id
      left join bundles b on b.org_id = e.org_id and b.id = e.bundle_id
      join org_users ou on ou.org_id = e.org_id and ou.id = e.org_user_id
      ${personJoin(orgId, ou)}
      where ${sql.join(filters, sql` and `)} and (ci.id is not null or b.id is not null)`,
    where: search,
    order,
    page: query.page,
    pageSize: query.pageSize,
  });
  return {
    rows: page.rows.map((row) => ({
      orgId: row.org_id,
      id: row.id,
      orgUserId: row.org_user_id,
      bundleId: row.bundle_id,
      contentId: row.content_id,
      status: row.status,
      source: row.source,
      grantedAt: new Date(row.granted_at),
      expiresAt: dateOrNull(row.expires_at),
      revokedAt: dateOrNull(row.revoked_at),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
      target: { type: row.target_type, id: row.target_id, title: row.target_title },
      profile: profileFrom(row.org_user_id, row),
    })),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
