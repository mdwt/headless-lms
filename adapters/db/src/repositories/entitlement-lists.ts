import { sql } from "drizzle-orm";
import type {
  AttendeesPageQuery,
  EventAttendeePerson,
  SpaceMembersQuery,
} from "@headless-lms/core/entitlements";
import type {
  EventAttendeeSource,
  OrgUserProfile,
  Page,
  SpaceMember,
  SpaceMemberStatus,
} from "@headless-lms/core/types";
import type { DbExecutor } from "../client.js";
import { opensEverySpaceOf } from "./role-holding.js";
import { ATTENDEE_SOURCE, attendance } from "./event-reports.js";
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
