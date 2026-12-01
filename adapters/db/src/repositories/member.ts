// member — Drizzle read repo (implements the reporting/member outbound port).
import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { DirectoryQuery, MemberReportRepository } from "@headless-lms/core/reporting/member";
import type { Page } from "@headless-lms/core/types";
import { orgUsers } from "../schema/organizations.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "./pg-errors.js";
import { namedPeople, namedPerson, namedPosition } from "./people-order.js";
import { communityMember } from "./reporting-access.js";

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
}
translateDbErrors(DrizzleMemberRepository);
