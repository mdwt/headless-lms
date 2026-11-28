// member — Drizzle read repo (implements the reporting/member outbound port).
import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  DirectoryQuery,
  EventAttendeeRow,
  EventReader,
  MemberReportRepository,
} from "@headless-lms/core/reporting/member";
import type { MemberEventsQuery, Page } from "@headless-lms/core/types";
import type { EventFaces } from "@headless-lms/core/reporting/events";
import { spaces } from "../schema/content.js";
import { spaceMembers } from "../schema/entitlements.js";
import { orgUsers } from "../schema/organizations.js";
import { contentAccess } from "../schema/reporting.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "./pg-errors.js";
import { namedPeople, namedPerson, namedPosition } from "./people-order.js";
import { oneOf } from "./grant-covers.js";
import { communityMember, communityPublished } from "./reporting-access.js";
import {
  directEventGrantIds,
  eventAttendeePage,
  eventFacesFor,
  memberEventIds,
} from "./event-reports.js";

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
    page: { page: number; pageSize: number },
  ): Promise<Page<EventAttendeeRow>> {
    return eventAttendeePage(this.db, orgId, eventId, page);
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
