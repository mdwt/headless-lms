// reporting/admin — Drizzle repository.
import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  AdminReportRepository,
  CommunityMembersQuery,
  Page,
  SpacePlacementStatus,
  SpaceRosterPage,
  SpaceRosterQuery,
  SpaceRosterRow,
} from "@headless-lms/core/reporting/admin";
import { communities, spaces } from "../schema/content.js";
import { spaceMembers } from "../schema/entitlements.js";
import { orgUsers } from "../schema/organizations.js";
import { contentAccess } from "../schema/reporting.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "./pg-errors.js";
import { idsParam, namedPeople, namedPerson, namedPosition } from "./people-order.js";

const namedOrgUser = namedPerson(orgUsers.id);

export class DrizzleAdminRepository implements AdminReportRepository {
  constructor(
    private readonly db: NodePgDatabase,
    private readonly logger: Logger = noopLogger,
  ) {}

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
}
translateDbErrors(DrizzleAdminRepository);
