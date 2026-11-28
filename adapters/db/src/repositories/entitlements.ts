import { and, asc, desc, eq, gt, inArray, sql, type SQL } from "drizzle-orm";
import { parseSort } from "@headless-lms/core/schemas";
import type { DbExecutor } from "../client.js";
import type {
  AccessFacts,
  EndingGrant,
  EndingGrantKey,
  EntitlementNotice,
  EntitlementsRepository,
  GrantKey,
  GrantsQuery,
  GrantTarget,
  InsertGrantInput,
  InsertSpaceMemberInput,
  SpaceMembersQuery,
} from "@headless-lms/core/entitlements";
import type { CommunityWithBundles } from "@headless-lms/core/content";
import type {
  Entitlement,
  EntitlementStatus,
  Logger,
  Page,
  SpaceMember,
  SpaceMemberStatus,
} from "@headless-lms/core/types";
import {
  entitlementEndingSoonNotices,
  entitlementExpiryNotices,
  entitlements,
  spaceMembers,
} from "../schema/entitlements.js";
import { grantExpired, grantIsActive, grantUnexpired, oneOf } from "./grant-covers.js";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { idsParam, namedPeople, namedPerson, namedPosition } from "./people-order.js";
import { pgErrorFields, translateDbErrors } from "./pg-errors.js";
import { NotFoundError } from "@headless-lms/core/shared/errors";

type ResolvedStatus = "active" | "expired" | "revoked";

// CASE expression: revoked beats everything; otherwise an elapsed expiry reads as
// expired; otherwise active.
const derivedStatus = sql<ResolvedStatus>`case
  when ${entitlements.status} = 'revoked' then 'revoked'
  when ${grantExpired(entitlements.expiresAt)} then 'expired'
  else 'active'
end`;

function at(date: Date): SQL {
  return sql`${date.toISOString()}::timestamptz`;
}

const expiryNoticed = sql`exists (
  select 1 from ${entitlementExpiryNotices}
  where ${entitlementExpiryNotices.orgId} = ${entitlements.orgId}
    and ${entitlementExpiryNotices.entitlementId} = ${entitlements.id}
    and ${entitlementExpiryNotices.expiresAt} = ${entitlements.expiresAt}
)`;

const endingSoonNoticed = sql`exists (
  select 1 from ${entitlementEndingSoonNotices}
  where ${entitlementEndingSoonNotices.orgId} = ${entitlements.orgId}
    and ${entitlementEndingSoonNotices.entitlementId} = ${entitlements.id}
    and ${entitlementEndingSoonNotices.communityId} = opens.community_id
    and ${entitlementEndingSoonNotices.expiresAt} = ${entitlements.expiresAt}
)`;

const opensJoin = sql`opens.target_id in (${entitlements.contentId}, ${entitlements.bundleId})`;

function opensOf(communities: Pick<CommunityWithBundles, "id" | "bundleIds">[]): SQL {
  const pairs = communities.flatMap((community) =>
    [community.id, ...community.bundleIds].map((targetId) => [targetId, community.id] as const),
  );
  return sql`unnest(${textArray(pairs.map(([targetId]) => targetId))}, ${textArray(
    pairs.map(([, communityId]) => communityId),
  )}) as opens(target_id, community_id)`;
}

function orgOpensOf(communities: Pick<CommunityWithBundles, "orgId" | "id" | "bundleIds">[]): SQL {
  const rows = communities.flatMap((community) =>
    [community.id, ...community.bundleIds].map(
      (targetId) => [community.orgId, targetId, community.id] as const,
    ),
  );
  return sql`unnest(${textArray(rows.map(([orgId]) => orgId))}, ${textArray(
    rows.map(([, targetId]) => targetId),
  )}, ${textArray(rows.map(([, , communityId]) => communityId))}) as opens(org_id, target_id, community_id)`;
}

function grantToAny(alias: SQL, targetIds: string[]): SQL {
  return sql`(${alias}.status = 'active' and ${grantUnexpired(sql`${alias}.expires_at`)} and (${alias}.content_id = any(${textArray(targetIds)}) or ${alias}.bundle_id = any(${textArray(targetIds)})))`;
}

const sortColumns = {
  status: derivedStatus,
  grantedAt: entitlements.grantedAt,
  expiresAt: entitlements.expiresAt,
  source: entitlements.source,
} as const;

const target = sql`coalesce(${entitlements.contentId}, ${entitlements.bundleId})`;

function textArray(values: string[]): SQL {
  return sql`${sql.param(values)}::text[]`;
}

function targetAmong(ids: string[]): SQL {
  return sql`(${entitlements.contentId} = any(${textArray(ids)}) or ${entitlements.bundleId} = any(${textArray(ids)}))`;
}

const selection = {
  orgId: entitlements.orgId,
  id: entitlements.id,
  orgUserId: entitlements.orgUserId,
  bundleId: entitlements.bundleId,
  contentId: entitlements.contentId,
  status: entitlements.status,
  source: entitlements.source,
  grantedAt: entitlements.grantedAt,
  expiresAt: entitlements.expiresAt,
  revokedAt: entitlements.revokedAt,
  createdAt: entitlements.createdAt,
  updatedAt: entitlements.updatedAt,
} as const;

interface Row {
  orgId: string;
  id: string;
  orgUserId: string;
  bundleId: string | null;
  contentId: string | null;
  status: EntitlementStatus;
  source: string;
  grantedAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function toEntitlement(row: Row): Entitlement {
  return {
    orgId: row.orgId,
    id: row.id,
    orgUserId: row.orgUserId,
    bundleId: row.bundleId,
    contentId: row.contentId,
    status: row.status,
    source: row.source,
    grantedAt: row.grantedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class DrizzleEntitlementsRepository implements EntitlementsRepository {
  constructor(
    private readonly db: DbExecutor,
    private readonly logger: Logger = noopLogger,
  ) {}

  async list(orgId: string, query: GrantsQuery): Promise<Page<Entitlement>> {
    const conditions: SQL[] = [eq(entitlements.orgId, orgId)];
    if (query.status) {
      conditions.push(inArray(derivedStatus, query.status));
    }
    if (query.source) {
      conditions.push(inArray(entitlements.source, query.source));
    }
    if (query.orgUserId) {
      conditions.push(eq(entitlements.orgUserId, query.orgUserId));
    }
    if (query.contentId) {
      conditions.push(eq(entitlements.contentId, query.contentId));
    }
    if (query.bundleId) {
      conditions.push(eq(entitlements.bundleId, query.bundleId));
    }
    if (query.targetIds) {
      conditions.push(targetAmong(query.targetIds));
    }
    if (query.search) {
      conditions.push(
        sql`(${entitlements.orgUserId} = any(${textArray(query.search.orgUserIds)}) or ${targetAmong(query.search.targetIds)})`,
      );
    }
    const where = and(...conditions);
    const offset = (query.page - 1) * query.pageSize;
    const { field, direction } = parseSort(query.sort ?? "-grantedAt");
    const tiebreak = direction === "desc" ? desc(entitlements.id) : asc(entitlements.id);

    const rows = query.order
      ? await this.db
          .select(selection)
          .from(entitlements)
          .leftJoin(
            sql`unnest(${textArray(
              "orgUserIds" in query.order ? query.order.orgUserIds : query.order.targetIds,
            )}) with ordinality as listed(id, position)`,
            sql`listed.id = ${"orgUserIds" in query.order ? entitlements.orgUserId : target}`,
          )
          .where(where)
          .orderBy(sql`listed.position nulls last`, tiebreak)
          .limit(query.pageSize)
          .offset(offset)
      : await this.db
          .select(selection)
          .from(entitlements)
          .where(where)
          .orderBy(this.sortOf(field, direction), tiebreak)
          .limit(query.pageSize)
          .offset(offset);

    const [{ total } = { total: 0 }] = await this.db
      .select({ total: sql<number>`cast(count(*) as int)` })
      .from(entitlements)
      .where(where);

    return {
      rows: rows.map(toEntitlement),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private sortOf(field: string, direction: "asc" | "desc"): SQL {
    const column = sortColumns[field as keyof typeof sortColumns] ?? entitlements.grantedAt;
    return direction === "desc" ? desc(column) : asc(column);
  }

  /** A grant targets exactly one of a bundle or a content item (db check
   *  constraint), so the upsert is inferred on whichever of the two partial
   *  uniques the target uses. */
  async insert(orgId: string, input: InsertGrantInput): Promise<Entitlement> {
    const bundleId = input.bundleId ?? null;
    const contentId = input.contentId ?? null;
    const target = bundleId
      ? [entitlements.orgId, entitlements.orgUserId, entitlements.bundleId]
      : [entitlements.orgId, entitlements.orgUserId, entitlements.contentId];

    const [row] = await orgUserMustExist(
      input.orgUserId,
      this.db
        .insert(entitlements)
        .values({
          orgId,
          orgUserId: input.orgUserId,
          bundleId,
          contentId,
          status: "active",
          source: input.source,
          grantedAt: new Date(),
          expiresAt: input.expiresAt,
        })
        .onConflictDoUpdate({
          target,
          set: {
            status: "active",
            source: input.source,
            grantedAt: new Date(),
            expiresAt: input.expiresAt,
            revokedAt: null,
          },
        })
        .returning(selection),
    );
    if (!row) {
      throw new Error("failed to insert entitlement");
    }
    return toEntitlement(row);
  }

  async lockGrant(orgId: string, key: GrantKey): Promise<Entitlement | null> {
    const target = key.bundleId
      ? eq(entitlements.bundleId, key.bundleId)
      : key.contentId
        ? eq(entitlements.contentId, key.contentId)
        : undefined;
    if (!target) {
      return null;
    }
    const [row] = await this.db
      .select(selection)
      .from(entitlements)
      .where(and(eq(entitlements.orgId, orgId), eq(entitlements.orgUserId, key.orgUserId), target))
      .for("update")
      .limit(1);
    return row ? toEntitlement(row) : null;
  }

  async revoke(orgId: string, id: string): Promise<Entitlement | null> {
    const [row] = await this.db
      .update(entitlements)
      .set({ status: "revoked", revokedAt: new Date() })
      .where(and(eq(entitlements.orgId, orgId), eq(entitlements.id, id)))
      .returning(selection);
    if (!row) {
      return null;
    }
    return toEntitlement(row);
  }

  async listGrantTargets(orgId: string, orgUserId: string): Promise<GrantTarget[]> {
    return this.db
      .select({ contentId: entitlements.contentId, bundleId: entitlements.bundleId })
      .from(entitlements)
      .where(
        and(
          eq(entitlements.orgId, orgId),
          eq(entitlements.orgUserId, orgUserId),
          grantIsActive(entitlements),
        ),
      );
  }

  holdsAnyGrant(orgId: string, orgUserId: string): Promise<boolean> {
    return this.holds(sql`exists (
      select 1 from ${entitlements}
      where ${entitlements.orgId} = ${orgId}
        and ${entitlements.orgUserId} = ${orgUserId}
        and ${grantIsActive(entitlements)}
    )`);
  }

  private async holds(predicate: SQL): Promise<boolean> {
    const result = await this.db.execute<{ covered: boolean }>(sql`select ${predicate} as covered`);
    const rows = Array.isArray(result) ? result : result.rows;
    return rows[0]?.covered === true;
  }

  async accessAmong(
    orgId: string,
    targetIds: string[],
    spaceId: string | null,
    orgUserIds: string[],
  ): Promise<AccessFacts[]> {
    const ids = [...new Set(orgUserIds)];
    if (ids.length === 0) {
      return [];
    }
    const activeInSpace = spaceId
      ? sql`exists (
          select 1 from space_members sm
          where sm.org_id = ${orgId}
            and sm.space_id = ${spaceId}
            and sm.org_user_id = asked.org_user_id
            and sm.status = 'active'
        )`
      : sql`false`;
    const result = await this.db.execute<{
      org_user_id: string;
      granted: boolean;
      active_in_space: boolean;
    }>(sql`select asked.org_user_id,
        exists (
          select 1 from entitlements e
          where e.org_id = ${orgId}
            and e.org_user_id = asked.org_user_id
            and ${grantToAny(sql`e`, targetIds)}
        ) as granted,
        ${activeInSpace} as active_in_space
      from unnest(${textArray(ids)}) with ordinality as asked(org_user_id, position)
      order by asked.position`);
    const rows = Array.isArray(result) ? result : result.rows;
    return rows.map((row) => ({
      orgUserId: row.org_user_id,
      granted: row.granted === true,
      activeInSpace: row.active_in_space === true,
    }));
  }

  async findSpaceMember(
    orgId: string,
    spaceId: string,
    orgUserId: string,
  ): Promise<SpaceMember | null> {
    const [row] = await this.db
      .select()
      .from(spaceMembers)
      .where(
        and(
          eq(spaceMembers.orgId, orgId),
          eq(spaceMembers.spaceId, spaceId),
          eq(spaceMembers.orgUserId, orgUserId),
        ),
      )
      .limit(1);
    return row ? toSpaceMember(row) : null;
  }

  async listSpaceMembersFor(
    orgId: string,
    orgUserId: string,
    communityId: string,
  ): Promise<SpaceMember[]> {
    const rows = await this.db
      .select()
      .from(spaceMembers)
      .where(
        and(
          eq(spaceMembers.orgId, orgId),
          eq(spaceMembers.orgUserId, orgUserId),
          eq(spaceMembers.communityId, communityId),
        ),
      );
    return rows.map(toSpaceMember);
  }

  async lockSpaceMember(
    orgId: string,
    spaceId: string,
    orgUserId: string,
  ): Promise<SpaceMember | null> {
    const [row] = await this.db
      .select()
      .from(spaceMembers)
      .where(
        and(
          eq(spaceMembers.orgId, orgId),
          eq(spaceMembers.spaceId, spaceId),
          eq(spaceMembers.orgUserId, orgUserId),
        ),
      )
      .for("update")
      .limit(1);
    return row ? toSpaceMember(row) : null;
  }

  async listSpaceMembers(
    orgId: string,
    spaceId: string,
    query: SpaceMembersQuery,
  ): Promise<Page<SpaceMember>> {
    const where = and(
      eq(spaceMembers.orgId, orgId),
      eq(spaceMembers.spaceId, spaceId),
      query.statuses ? inArray(spaceMembers.status, query.statuses) : undefined,
      query.excluding?.length
        ? sql`not ${oneOf(sql`${spaceMembers.orgUserId}`, query.excluding)}`
        : undefined,
      query.people && query.sort?.field !== "people"
        ? sql`${spaceMembers.orgUserId} = any(${idsParam(query.people)})`
        : undefined,
    );
    const sort = query.sort ?? { field: "createdAt", direction: "asc" };
    const order = sort.direction === "desc" ? desc : asc;
    const byPeople = sort.field === "people" && query.people !== undefined;
    const orderBy = byPeople
      ? [asc(namedPosition), order(spaceMembers.id)]
      : sort.field === "status"
        ? [order(spaceMembers.status), order(spaceMembers.createdAt), order(spaceMembers.id)]
        : [order(spaceMembers.createdAt), order(spaceMembers.id)];
    const from = byPeople
      ? this.db
          .select({ member: spaceMembers })
          .from(spaceMembers)
          .innerJoin(namedPeople(query.people ?? []), namedPerson(spaceMembers.orgUserId))
      : this.db.select({ member: spaceMembers }).from(spaceMembers);
    const rows = await from
      .where(where)
      .orderBy(...orderBy)
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    const counted = byPeople
      ? this.db
          .select({ total: sql<number>`cast(count(*) as int)` })
          .from(spaceMembers)
          .innerJoin(namedPeople(query.people ?? []), namedPerson(spaceMembers.orgUserId))
      : this.db.select({ total: sql<number>`cast(count(*) as int)` }).from(spaceMembers);
    const [{ total } = { total: 0 }] = await counted.where(where);
    return {
      rows: rows.map((row) => toSpaceMember(row.member)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async spaceMemberCounts(
    orgId: string,
    spaceId: string,
    excluding: string[],
  ): Promise<Record<SpaceMemberStatus, number>> {
    const rows = await this.db
      .select({ status: spaceMembers.status, total: sql<number>`cast(count(*) as int)` })
      .from(spaceMembers)
      .where(
        and(
          eq(spaceMembers.orgId, orgId),
          eq(spaceMembers.spaceId, spaceId),
          excluding.length > 0
            ? sql`not ${oneOf(sql`${spaceMembers.orgUserId}`, excluding)}`
            : undefined,
        ),
      )
      .groupBy(spaceMembers.status);
    const counts: Record<SpaceMemberStatus, number> = {
      requested: 0,
      invited: 0,
      active: 0,
      revoked: 0,
    };
    for (const row of rows) {
      counts[row.status] = row.total;
    }
    return counts;
  }

  async insertSpaceMember(orgId: string, input: InsertSpaceMemberInput): Promise<SpaceMember> {
    const [row] = await spaceMustExist(
      input.spaceId,
      this.db
        .insert(spaceMembers)
        .values({
          orgId,
          communityId: input.communityId,
          spaceId: input.spaceId,
          orgUserId: input.orgUserId,
          status: input.status,
          source: input.source,
        })
        .returning(),
    );
    if (!row) {
      throw new Error("failed to insert space member");
    }
    return toSpaceMember(row);
  }

  async updateSpaceMemberStatus(
    orgId: string,
    id: string,
    status: SpaceMemberStatus,
  ): Promise<SpaceMember | null> {
    const [row] = await this.db
      .update(spaceMembers)
      .set({ status })
      .where(and(eq(spaceMembers.orgId, orgId), eq(spaceMembers.id, id)))
      .returning();
    return row ? toSpaceMember(row) : null;
  }

  async deleteSpaceMember(orgId: string, id: string): Promise<void> {
    await this.db
      .delete(spaceMembers)
      .where(and(eq(spaceMembers.orgId, orgId), eq(spaceMembers.id, id)));
  }

  async countActiveSpaceMembers(
    orgId: string,
    spaceId: string,
    targetIds: string[],
    excluding: string[],
  ): Promise<number> {
    const [row] = await this.db
      .select({ total: sql<number>`cast(count(*) as int)` })
      .from(spaceMembers)
      .where(
        and(
          eq(spaceMembers.orgId, orgId),
          eq(spaceMembers.spaceId, spaceId),
          eq(spaceMembers.status, "active"),
          sql`exists (
            select 1 from entitlements e
            where e.org_id = "space_members"."org_id"
              and e.org_user_id = "space_members"."org_user_id"
              and ${grantToAny(sql`e`, targetIds)}
          )`,
          excluding.length > 0
            ? sql`not ${oneOf(sql`${spaceMembers.orgUserId}`, excluding)}`
            : undefined,
        ),
      );
    return row?.total ?? 0;
  }

  async activeSpaceIds(orgId: string, orgUserId: string, communityId: string): Promise<string[]> {
    const rows = await this.db
      .select({ spaceId: spaceMembers.spaceId })
      .from(spaceMembers)
      .where(
        and(
          eq(spaceMembers.orgId, orgId),
          eq(spaceMembers.orgUserId, orgUserId),
          eq(spaceMembers.communityId, communityId),
          eq(spaceMembers.status, "active"),
        ),
      );
    return rows.map((row) => row.spaceId);
  }

  async listGrantsExpiredBy(
    orgId: string,
    now: Date,
    limit: number,
    afterId?: string,
  ): Promise<Entitlement[]> {
    const rows = await this.db
      .select(selection)
      .from(entitlements)
      .where(
        and(
          this.expiredUnnoticed(orgId, now),
          afterId === undefined ? undefined : gt(entitlements.id, afterId),
        ),
      )
      .orderBy(asc(entitlements.id))
      .limit(limit);
    return rows.map(toEntitlement);
  }

  async listGrantsEndingBetween(
    orgId: string,
    communities: Pick<CommunityWithBundles, "id" | "bundleIds">[],
    after: Date,
    until: Date,
    limit: number,
    afterKey?: EndingGrantKey,
  ): Promise<EndingGrant[]> {
    if (communities.length === 0) {
      return [];
    }
    const rows = await this.db
      .select({ ...selection, communityId: sql<string>`opens.community_id` })
      .from(entitlements)
      .innerJoin(opensOf(communities), opensJoin)
      .where(
        and(
          this.endingUnnoticed(orgId, after, until),
          afterKey
            ? sql`(${entitlements.id}, opens.community_id) > (${afterKey.entitlementId}, ${afterKey.communityId})`
            : undefined,
        ),
      )
      .orderBy(asc(entitlements.id), sql`opens.community_id asc`)
      .limit(limit);
    return rows.map(({ communityId, ...grant }) => ({
      grant: toEntitlement(grant),
      communityId,
    }));
  }

  async orgIdsWithGrantsEndingBetween(after: Date, until: Date): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ orgId: entitlements.orgId })
      .from(entitlements)
      .where(
        and(
          grantIsActive(entitlements, at(after)),
          grantExpired(entitlements.expiresAt, at(until)),
        ),
      );
    return rows.map((row) => row.orgId);
  }

  async orgIdsWithDueNotices(
    now: Date,
    until: Date,
    communities: Pick<CommunityWithBundles, "orgId" | "id" | "bundleIds">[],
  ): Promise<string[]> {
    const expired = this.db
      .selectDistinct({ orgId: entitlements.orgId })
      .from(entitlements)
      .where(this.expiredUnnoticed(null, now));
    if (communities.length === 0) {
      return (await expired).map((row) => row.orgId).sort();
    }
    const ending = this.db
      .selectDistinct({ orgId: entitlements.orgId })
      .from(entitlements)
      .innerJoin(
        orgOpensOf(communities),
        sql`opens.org_id = ${entitlements.orgId} and ${opensJoin}`,
      )
      .where(this.endingUnnoticed(null, now, until));
    const rows = await expired.union(ending);
    return rows.map((row) => row.orgId).sort();
  }

  async claimNotice(orgId: string, notice: EntitlementNotice, now: Date): Promise<boolean> {
    const statement =
      notice.kind === "expired"
        ? sql`insert into ${entitlementExpiryNotices} ("org_id", "entitlement_id", "expires_at", "notified_at")
            values (${orgId}, ${notice.entitlementId}, ${at(notice.expiresAt)}, ${at(now)})
            on conflict do nothing
            returning "entitlement_id"`
        : sql`insert into ${entitlementEndingSoonNotices} ("org_id", "entitlement_id", "community_id", "expires_at", "notified_at")
            values (${orgId}, ${notice.entitlementId}, ${notice.communityId}, ${at(notice.expiresAt)}, ${at(now)})
            on conflict do nothing
            returning "entitlement_id"`;
    const result = await this.db.execute<{ entitlement_id: string }>(statement);
    const rows = Array.isArray(result) ? result : result.rows;
    return rows.length > 0;
  }

  private expiredUnnoticed(orgId: string | null, now: Date): SQL {
    return and(
      orgId === null ? undefined : eq(entitlements.orgId, orgId),
      eq(entitlements.status, "active"),
      grantExpired(entitlements.expiresAt, at(now)),
      sql`not ${expiryNoticed}`,
    )!;
  }

  private endingUnnoticed(orgId: string | null, after: Date, until: Date): SQL {
    return and(
      orgId === null ? undefined : eq(entitlements.orgId, orgId),
      grantIsActive(entitlements, at(after)),
      grantExpired(entitlements.expiresAt, at(until)),
      sql`not ${endingSoonNoticed}`,
    )!;
  }

  async communityMemberIds(
    orgId: string,
    targetIds: string[],
    readerIds: string[],
  ): Promise<string[]> {
    const result = await this.db.execute<{ org_user_id: string }>(sql`select org_user_id from (
        select unnest(${textArray(readerIds)}) as org_user_id
        union
        select e.org_user_id from entitlements e
        where e.org_id = ${orgId} and ${grantToAny(sql`e`, targetIds)}
      ) as members
      order by org_user_id`);
    const rows = Array.isArray(result) ? result : result.rows;
    return rows.map((row) => row.org_user_id);
  }

  async lockCapacity(orgId: string, id: string): Promise<void> {
    await this.db.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`entitlements:${orgId}:${id}`}))`,
    );
  }

  async countGrantHolders(orgId: string, targetIds: string[]): Promise<number> {
    const [row] = await this.db
      .select({ total: sql<number>`count(distinct ${entitlements.orgUserId})::int` })
      .from(entitlements)
      .where(
        and(eq(entitlements.orgId, orgId), grantIsActive(entitlements), targetAmong(targetIds)),
      );
    return Number(row?.total ?? 0);
  }

  async grantedOrgUserIds(orgId: string, targetIds: string[]): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ orgUserId: entitlements.orgUserId })
      .from(entitlements)
      .where(
        and(eq(entitlements.orgId, orgId), grantIsActive(entitlements), targetAmong(targetIds)),
      )
      .orderBy(asc(entitlements.orgUserId));
    return rows.map((row) => row.orgUserId);
  }
}

const ORG_USER_FK = "entitlements_org_id_org_user_id_org_users_org_id_id_fk";

async function orgUserMustExist<T>(orgUserId: string, query: PromiseLike<T>): Promise<T> {
  try {
    return await query;
  } catch (err) {
    const pg = pgErrorFields(err);
    if (pg?.code === "23503" && pg.constraint === ORG_USER_FK) {
      throw new NotFoundError("Org user", orgUserId);
    }
    throw err;
  }
}

const SPACE_FKS = new Set([
  "space_members_org_id_space_id_community_id_spaces_org_id_id_com",
  "space_members_org_id_community_id_communities_org_id_id_fk",
]);

async function spaceMustExist<T>(spaceId: string, query: PromiseLike<T>): Promise<T> {
  try {
    return await query;
  } catch (err) {
    const pg = pgErrorFields(err);
    if (pg?.code === "23503" && pg.constraint && SPACE_FKS.has(pg.constraint)) {
      throw new NotFoundError("Space", spaceId);
    }
    throw err;
  }
}

function toSpaceMember(row: {
  orgId: string;
  id: string;
  communityId: string;
  spaceId: string;
  orgUserId: string;
  status: SpaceMemberStatus;
  source: "request" | "invite" | "manual";
  createdAt: Date;
  updatedAt: Date;
}): SpaceMember {
  return {
    orgId: row.orgId,
    id: row.id,
    communityId: row.communityId,
    spaceId: row.spaceId,
    orgUserId: row.orgUserId,
    status: row.status,
    source: row.source,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

translateDbErrors(DrizzleEntitlementsRepository);
