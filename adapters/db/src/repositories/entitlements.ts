import { and, asc, desc, eq, gt, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import type { DbExecutor } from "../client.js";
import type {
  AccessFacts,
  CommunityReaders,
  EndingGrant,
  EndingGrantKey,
  EntitlementNotice,
  EntitlementsRepository,
  GrantKey,
  GrantTarget,
  InsertGrantInput,
  InsertSpaceMemberInput,
  SpaceMembersQuery,
} from "@headless-lms/core/entitlements";
import type {
  ContentType,
  Entitlement,
  EntitlementListItem,
  EntitlementStatus,
  EntitlementTarget,
  EntitlementsQuery,
  Logger,
  Page,
  SpaceMember,
  SpaceMemberStatus,
} from "@headless-lms/core/types";
import {
  contentAccess,
  entitlementEndingSoonNotices,
  entitlementExpiryNotices,
  entitlements,
  orgUsers,
  spaceMembers,
  users,
} from "../schema/index.js";
import {
  grantExpired,
  grantIsActive,
  communityMember,
  grantOpens,
  holdsCommunity,
  oneOf,
} from "./grant-covers.js";
import {
  bundles,
  communities,
  contentItems,
  courses,
  downloads,
  events,
} from "../schema/content.js";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { pgErrorFields, translateDbErrors } from "./pg-errors.js";
import { studentFirstName, studentLastName } from "./org-user-profile.js";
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
    and ${entitlementEndingSoonNotices.communityId} = ${communities.id}
    and ${entitlementEndingSoonNotices.expiresAt} = ${entitlements.expiresAt}
)`;

const opensPublishedCommunity = and(
  eq(communities.orgId, entitlements.orgId),
  eq(communities.status, "published"),
  grantOpens(entitlements, sql`${communities.id}`, "community"),
);

// Display name of the grant's target, whatever it is. One LEFT JOIN per concrete
// content table plus one for bundles; exactly one hits per row (a grant targets
// either a bundle or a single content item), so the COALESCE picks the single
// non-null title. Extended per new content type.
const contentTitle = sql<string>`coalesce(${courses.title}, ${downloads.title}, ${communities.title}, ${events.title}, ${bundles.name})`;

// Sortable columns by the client-facing field name. `status` sorts on the derived
// expression so the ordering matches the displayed value; `contentTitle` on the
// coalesced join expression.
const sortColumns = {
  firstName: studentFirstName,
  lastName: studentLastName,
  email: users.email,
  contentTitle,
  status: derivedStatus,
  grantedAt: entitlements.grantedAt,
  expiresAt: entitlements.expiresAt,
  source: entitlements.source,
} as const;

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

const listSelection = {
  ...selection,
  firstName: studentFirstName,
  lastName: studentLastName,
  email: users.email,
  targetType: sql<EntitlementTarget["type"]>`coalesce(${contentItems.type}, 'bundle')`,
  targetTitle: contentTitle,
} as const;

interface ListRow extends Row {
  firstName: string | null;
  lastName: string | null;
  email: string;
  targetType: EntitlementTarget["type"];
  targetTitle: string;
}

function toListItem(row: ListRow, people: boolean): EntitlementListItem {
  return {
    ...toEntitlement(row),
    firstName: people ? row.firstName : null,
    lastName: people ? row.lastName : null,
    email: people ? row.email : null,
    target: { type: row.targetType, title: row.targetTitle },
  };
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

  /** entitlements → org_users + the grant's target: content_items (type) and one
   *  LEFT JOIN per concrete content table (title), or bundles (name). Both target
   *  joins are LEFT — a row carries one of the two, never both. */
  private joined(where: SQL | undefined) {
    return this.db
      .select(listSelection)
      .from(entitlements)
      .innerJoin(
        orgUsers,
        and(eq(orgUsers.orgId, entitlements.orgId), eq(orgUsers.id, entitlements.orgUserId)),
      )
      .innerJoin(users, eq(users.id, orgUsers.userId))
      .leftJoin(
        contentItems,
        and(
          eq(contentItems.orgId, entitlements.orgId),
          eq(contentItems.id, entitlements.contentId),
        ),
      )
      .leftJoin(
        bundles,
        and(eq(bundles.orgId, entitlements.orgId), eq(bundles.id, entitlements.bundleId)),
      )
      .leftJoin(
        courses,
        and(eq(courses.orgId, entitlements.orgId), eq(courses.id, entitlements.contentId)),
      )
      .leftJoin(
        downloads,
        and(eq(downloads.orgId, entitlements.orgId), eq(downloads.id, entitlements.contentId)),
      )
      .leftJoin(
        communities,
        and(eq(communities.orgId, entitlements.orgId), eq(communities.id, entitlements.contentId)),
      )
      .leftJoin(
        events,
        and(eq(events.orgId, entitlements.orgId), eq(events.id, entitlements.contentId)),
      )
      .where(where);
  }

  async list(
    orgId: string,
    query: EntitlementsQuery,
    options: { people: boolean },
  ): Promise<Page<EntitlementListItem>> {
    const conditions: SQL[] = [eq(entitlements.orgId, orgId)];
    if (query.status) {
      conditions.push(sql`${derivedStatus} = ${query.status}`);
    }
    if (query.source) {
      conditions.push(eq(entitlements.source, query.source));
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
    if (query.type) {
      conditions.push(eq(contentItems.type, query.type));
    }
    if (query.search) {
      const pattern = `%${query.search}%`;
      conditions.push(
        options.people
          ? (or(
              ilike(studentFirstName, pattern),
              ilike(studentLastName, pattern),
              ilike(users.email, pattern),
              ilike(contentTitle, pattern),
            ) as SQL)
          : ilike(contentTitle, pattern),
      );
    }
    const where = and(...conditions);

    // Sort: `-field` for descending; default to most-recently granted first.
    let orderBy: SQL;
    if (query.sort) {
      const isDesc = query.sort.startsWith("-");
      const field = (isDesc ? query.sort.slice(1) : query.sort) as keyof typeof sortColumns;
      const personal = field === "firstName" || field === "lastName" || field === "email";
      const col =
        (personal && !options.people ? undefined : sortColumns[field]) ?? entitlements.grantedAt;
      orderBy = isDesc ? desc(col) : asc(col);
    } else {
      orderBy = desc(entitlements.grantedAt);
    }

    const offset = (query.page - 1) * query.pageSize;

    const rows = await this.joined(where)
      .orderBy(orderBy, asc(entitlements.id))
      .limit(query.pageSize)
      .offset(offset);

    const [{ total } = { total: 0 }] = await this.db
      .select({ total: sql<number>`cast(count(*) as int)` })
      .from(entitlements)
      .innerJoin(
        orgUsers,
        and(eq(orgUsers.orgId, entitlements.orgId), eq(orgUsers.id, entitlements.orgUserId)),
      )
      .innerJoin(users, eq(users.id, orgUsers.userId))
      .leftJoin(
        contentItems,
        and(
          eq(contentItems.orgId, entitlements.orgId),
          eq(contentItems.id, entitlements.contentId),
        ),
      )
      .leftJoin(
        bundles,
        and(eq(bundles.orgId, entitlements.orgId), eq(bundles.id, entitlements.bundleId)),
      )
      .leftJoin(
        courses,
        and(eq(courses.orgId, entitlements.orgId), eq(courses.id, entitlements.contentId)),
      )
      .leftJoin(
        downloads,
        and(eq(downloads.orgId, entitlements.orgId), eq(downloads.id, entitlements.contentId)),
      )
      .leftJoin(
        communities,
        and(eq(communities.orgId, entitlements.orgId), eq(communities.id, entitlements.contentId)),
      )
      .leftJoin(
        events,
        and(eq(events.orgId, entitlements.orgId), eq(events.id, entitlements.contentId)),
      )
      .where(where);

    return {
      rows: rows.map((row) => toListItem(row, options.people)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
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

  async hasAccess(orgId: string, orgUserId: string, contentId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: contentAccess.entitlementId })
      .from(contentAccess)
      .where(
        and(
          eq(contentAccess.orgId, orgId),
          eq(contentAccess.orgUserId, orgUserId),
          eq(contentAccess.contentId, contentId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async listAccessibleContent(
    orgId: string,
    orgUserId: string,
    type?: ContentType,
  ): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ contentId: contentAccess.contentId })
      .from(contentAccess)
      .innerJoin(
        contentItems,
        and(
          eq(contentItems.orgId, contentAccess.orgId),
          eq(contentItems.id, contentAccess.contentId),
        ),
      )
      .where(
        and(
          eq(contentAccess.orgId, orgId),
          eq(contentAccess.orgUserId, orgUserId),
          type ? eq(contentItems.type, type) : undefined,
        ),
      );
    return rows.map((r) => r.contentId);
  }

  hasCommunityAccess(orgId: string, orgUserId: string, communityId: string): Promise<boolean> {
    return this.holds(holdsCommunity(sql`${orgId}`, sql`${orgUserId}`, sql`${communityId}`));
  }

  holdsAnyGrant(orgId: string, orgUserId: string): Promise<boolean> {
    return this.holds(sql`exists (
      select 1 from ${entitlements}
      where ${entitlements.orgId} = ${orgId}
        and ${entitlements.orgUserId} = ${orgUserId}
        and ${grantIsActive(entitlements)}
    )`);
  }

  async contentTypeOf(orgId: string, contentId: string): Promise<ContentType | null> {
    const [row] = await this.db
      .select({ type: contentItems.type })
      .from(contentItems)
      .where(and(eq(contentItems.orgId, orgId), eq(contentItems.id, contentId)))
      .limit(1);
    return (row?.type as ContentType | undefined) ?? null;
  }

  private async holds(predicate: SQL): Promise<boolean> {
    const result = await this.db.execute<{ covered: boolean }>(sql`select ${predicate} as covered`);
    const rows = Array.isArray(result) ? result : result.rows;
    return rows[0]?.covered === true;
  }

  async communitiesOpenedBy(orgId: string, grant: GrantTarget): Promise<string[]> {
    if (!grant.contentId && !grant.bundleId) {
      return [];
    }
    const target = {
      orgId: sql`${orgId}`,
      contentId: sql`${grant.contentId ?? null}::text`,
      bundleId: sql`${grant.bundleId ?? null}::text`,
    };
    const rows = await this.db
      .select({ id: communities.id })
      .from(communities)
      .where(
        and(
          eq(communities.orgId, orgId),
          eq(communities.status, "published"),
          grantOpens(target, sql`${communities.id}`, "community"),
        ),
      )
      .orderBy(asc(communities.id));
    return rows.map((row) => row.id);
  }

  async accessAmong(
    orgId: string,
    communityId: string,
    spaceId: string | null,
    orgUserIds: string[],
  ): Promise<AccessFacts[]> {
    if (orgUserIds.length === 0) {
      return [];
    }
    const activeInSpace = spaceId
      ? sql<boolean>`exists (
          select 1 from space_members sm
          where sm.org_id = ${sql`${orgUsers.orgId}`}
            and sm.space_id = ${spaceId}
            and sm.org_user_id = ${sql`${orgUsers.id}`}
            and sm.status = 'active'
        )`
      : sql<boolean>`false`;
    const rows = await this.db
      .select({
        orgUserId: orgUsers.id,
        granted: sql<boolean>`${holdsCommunity(sql`${orgUsers.orgId}`, sql`${orgUsers.id}`, sql`${communityId}`)}`,
        activeInSpace,
      })
      .from(orgUsers)
      .where(and(eq(orgUsers.orgId, orgId), inArray(orgUsers.id, orgUserIds)));
    return rows.map((row) => ({
      orgUserId: row.orgUserId,
      granted: row.granted === true,
      activeInSpace: row.activeInSpace === true,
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
    );
    const rows = await this.db
      .select()
      .from(spaceMembers)
      .where(where)
      .orderBy(asc(spaceMembers.createdAt), asc(spaceMembers.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    const [{ total } = { total: 0 }] = await this.db
      .select({ total: sql<number>`cast(count(*) as int)` })
      .from(spaceMembers)
      .where(where);
    return { rows: rows.map(toSpaceMember), total, page: query.page, pageSize: query.pageSize };
  }

  async insertSpaceMember(orgId: string, input: InsertSpaceMemberInput): Promise<SpaceMember> {
    const [row] = await this.db
      .insert(spaceMembers)
      .values({
        orgId,
        communityId: input.communityId,
        spaceId: input.spaceId,
        orgUserId: input.orgUserId,
        status: input.status,
        source: input.source,
      })
      .returning();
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
          holdsCommunity(
            sql`${spaceMembers.orgId}`,
            sql`${spaceMembers.orgUserId}`,
            sql`${spaceMembers.communityId}`,
          ),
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
    after: Date,
    until: Date,
    limit: number,
    afterKey?: EndingGrantKey,
  ): Promise<EndingGrant[]> {
    const rows = await this.db
      .select({ ...selection, communityId: communities.id })
      .from(entitlements)
      .innerJoin(communities, opensPublishedCommunity)
      .where(
        and(
          this.endingUnnoticed(orgId, after, until),
          afterKey
            ? sql`(${entitlements.id}, ${communities.id}) > (${afterKey.entitlementId}, ${afterKey.communityId})`
            : undefined,
        ),
      )
      .orderBy(asc(entitlements.id), asc(communities.id))
      .limit(limit);
    return rows.map(({ communityId, ...grant }) => ({
      grant: toEntitlement(grant),
      communityId,
    }));
  }

  async orgIdsWithDueNotices(now: Date, until: Date): Promise<string[]> {
    const expired = this.db
      .selectDistinct({ orgId: entitlements.orgId })
      .from(entitlements)
      .where(this.expiredUnnoticed(null, now));
    const ending = this.db
      .selectDistinct({ orgId: entitlements.orgId })
      .from(entitlements)
      .innerJoin(communities, opensPublishedCommunity)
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
    communityId: string,
    readerIds: string[],
  ): Promise<string[]> {
    const rows = await this.db
      .select({ id: orgUsers.id })
      .from(orgUsers)
      .where(
        and(
          eq(orgUsers.orgId, orgId),
          communityMember(
            sql`${orgUsers.orgId}`,
            sql`${orgUsers.id}`,
            sql`${communityId}`,
            readerIds,
          ),
        ),
      )
      .orderBy(asc(orgUsers.id));
    return rows.map((row) => row.id);
  }

  async communityIdsOpenedFor(orgId: string, orgUserId: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ id: communities.id })
      .from(communities)
      .where(
        and(
          eq(communities.orgId, orgId),
          holdsCommunity(sql`${communities.orgId}`, sql`${orgUserId}`, sql`${communities.id}`),
        ),
      )
      .orderBy(asc(communities.id));
    return rows.map((row) => row.id);
  }

  async lockCapacity(orgId: string, contentId: string): Promise<void> {
    await this.db.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`entitlements:${orgId}:${contentId}`}))`,
    );
  }

  async grantedOrgUserIds(orgId: string, contentId: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ orgUserId: contentAccess.orgUserId })
      .from(contentAccess)
      .where(and(eq(contentAccess.orgId, orgId), eq(contentAccess.contentId, contentId)))
      .orderBy(asc(contentAccess.orgUserId));
    return rows.map((row) => row.orgUserId);
  }

  async openCommunityIds(
    orgId: string,
    orgUserId: string,
    readers: CommunityReaders,
  ): Promise<string[]> {
    const rows = await this.db
      .select({ id: communities.id })
      .from(communities)
      .where(
        and(
          eq(communities.orgId, orgId),
          readers.all
            ? undefined
            : or(
                oneOf(sql`${communities.id}`, readers.ids),
                holdsCommunity(
                  sql`${communities.orgId}`,
                  sql`${orgUserId}`,
                  sql`${communities.id}`,
                ),
              ),
        ),
      )
      .orderBy(asc(communities.id));
    return rows.map((row) => row.id);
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
