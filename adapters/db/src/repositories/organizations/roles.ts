import { and, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  OWNER_ROLE_KEY,
  type ActorFacts,
  type AssignmentRow,
  type CallerFacts,
  type HolderPageQuery,
  type HolderRecord,
  type Page,
  type PersonRolesQuery,
  type StoredOrgRole,
} from "@headless-lms/core/organizations";
import type { ContentType, Level, Permission, RoleAssignment } from "@headless-lms/core/types";
import { orgUsers } from "../../schema/organizations.js";
import { orgRoles, roleAssignments } from "../../schema/roles.js";
import type { DbExecutor } from "../../client.js";
import {
  listPage,
  orgUserRef,
  personColumns,
  personJoin,
  personOrder,
  personSearch,
  profileFrom,
  type PersonRow,
} from "../person.js";
import { holdsRoleOn } from "../role-holding.js";
import { holdsCommunity } from "../reporting-access.js";

const holder = orgUserRef("ou");

type RoleRow = typeof orgRoles.$inferSelect;
type AssignmentRecordRow = typeof roleAssignments.$inferSelect;

function toStored(row: RoleRow): StoredOrgRole {
  return {
    key: row.key,
    name: row.name,
    description: row.description,
    base: row.base,
    levels: (row.levels as Level[] | null) ?? null,
    permissions: row.permissions as Partial<Record<Permission, boolean>>,
    team: row.team,
  };
}

function toAssignment(row: AssignmentRecordRow): RoleAssignment {
  return {
    id: row.id,
    orgId: row.orgId,
    orgUserId: row.orgUserId,
    roleKey: row.roleKey,
    contentId: row.contentId,
    contentType: row.contentType,
    assignedBy: row.assignedBy,
    createdAt: row.createdAt,
  };
}

function toRow(row: {
  roleKey: string;
  contentId: string | null;
  contentType: string | null;
}): AssignmentRow {
  return {
    roleKey: row.roleKey,
    contentId: row.contentId,
    contentType: row.contentType as ContentType | null,
  };
}

type StoredRoleJson = {
  key: string;
  name: string | null;
  description: string | null;
  base: string;
  levels: string[] | null;
  permissions: Record<string, boolean>;
  team: boolean | null;
};

type FactsRow = {
  org_user_id: string | null;
  status: "invited" | "active" | null;
  assignments: { roleKey: string; contentId: string | null; contentType: string | null }[];
  roles: StoredRoleJson[];
};

function toStoredJson(role: StoredRoleJson): StoredOrgRole {
  return {
    key: role.key,
    name: role.name,
    description: role.description,
    base: role.base,
    levels: (role.levels as Level[] | null) ?? null,
    permissions: role.permissions as Partial<Record<Permission, boolean>>,
    team: role.team,
  };
}

function assignmentsJson(orgId: SQL, orgUserId: SQL): SQL {
  return sql`coalesce(
    (select json_agg(json_build_object(
        'roleKey', ra.role_key,
        'contentId', ra.content_id,
        'contentType', ra.content_type))
     from role_assignments ra
     where ra.org_id = ${orgId} and ra.org_user_id = ${orgUserId}),
    '[]'::json
  )`;
}

function rolesJson(orgId: SQL): SQL {
  return sql`coalesce(
    (select json_agg(json_build_object(
        'key', r.key,
        'name', r.name,
        'description', r.description,
        'base', r.base,
        'levels', r.levels,
        'permissions', r.permissions,
        'team', r.team))
     from org_roles r
     where r.org_id = ${orgId}),
    '[]'::json
  )`;
}

export async function actorFacts(
  db: NodePgDatabase,
  orgId: string,
  orgUserId: string,
): Promise<ActorFacts | null> {
  const result = await db.execute<FactsRow>(sql`
      select ou.id as org_user_id, ou.status,
        ${assignmentsJson(sql`ou.org_id`, sql`ou.id`)} as assignments,
        ${rolesJson(sql`ou.org_id`)} as roles
      from org_users ou
      where ou.org_id = ${orgId} and ou.id = ${orgUserId}
    `);
  const row = result.rows[0];
  if (!row?.org_user_id || !row.status) {
    return null;
  }
  return {
    orgUserId: row.org_user_id,
    status: row.status,
    assignments: row.assignments.map(toRow),
    storedRoles: row.roles.map(toStoredJson),
  };
}

export async function callerFacts(
  db: NodePgDatabase,
  authOrgId: string,
  userId: string | null,
): Promise<CallerFacts | null> {
  const result = await db.execute<FactsRow & { org_id: string }>(sql`
      select o.id as org_id, ou.id as org_user_id, ou.status,
        ${assignmentsJson(sql`o.id`, sql`ou.id`)} as assignments,
        ${rolesJson(sql`o.id`)} as roles
      from organizations o
      left join org_users ou on ou.org_id = o.id and ou.user_id = ${userId}
      where o.external_id = ${authOrgId}
      limit 1
    `);
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  return {
    orgId: row.org_id,
    userId,
    orgUser:
      row.org_user_id && row.status
        ? {
            orgUserId: row.org_user_id,
            status: row.status,
            assignments: row.assignments.map(toRow),
            storedRoles: row.roles.map(toStoredJson),
          }
        : null,
  };
}

export async function storedRoles(db: NodePgDatabase, orgId: string): Promise<StoredOrgRole[]> {
  const rows = await db
    .select()
    .from(orgRoles)
    .where(eq(orgRoles.orgId, orgId))
    .orderBy(orgRoles.createdAt, orgRoles.id);
  return rows.map(toStored);
}

export async function saveStoredRole(
  db: NodePgDatabase,
  orgId: string,
  role: StoredOrgRole,
): Promise<void> {
  const values = {
    name: role.name,
    description: role.description,
    base: role.base,
    levels: role.levels,
    permissions: role.permissions as Record<string, boolean>,
    team: role.team,
  };
  await db
    .insert(orgRoles)
    .values({ orgId, key: role.key, ...values })
    .onConflictDoUpdate({ target: [orgRoles.orgId, orgRoles.key], set: values });
}

export async function deleteStoredRole(
  db: NodePgDatabase,
  orgId: string,
  key: string,
): Promise<boolean> {
  const rows = await db
    .delete(orgRoles)
    .where(and(eq(orgRoles.orgId, orgId), eq(orgRoles.key, key)))
    .returning({ key: orgRoles.key });
  return rows.length > 0;
}

export async function assignmentsOf(
  db: NodePgDatabase,
  orgId: string,
  orgUserId: string,
): Promise<RoleAssignment[]> {
  const rows = await db
    .select()
    .from(roleAssignments)
    .where(and(eq(roleAssignments.orgId, orgId), eq(roleAssignments.orgUserId, orgUserId)));
  return rows.map(toAssignment);
}

export async function assignmentPageOf(
  db: NodePgDatabase,
  orgId: string,
  orgUserId: string,
  query: PersonRolesQuery & { defaultOrgRole: string },
): Promise<Page<AssignmentRow>> {
  const held = sql`
    with own as (
      select role_key, content_id, content_type, created_at, id
      from role_assignments
      where org_id = ${orgId} and org_user_id = ${orgUserId}
    )
    select role_key, content_id, content_type, created_at, id from own
    union all
    select ${query.defaultOrgRole}, null, null, null, ''
    where not exists (select 1 from own where content_id is null)
  `;
  const [page, counted] = await Promise.all([
    db.execute<{ role_key: string; content_id: string | null; content_type: string | null }>(sql`
      select role_key, content_id, content_type from (${held}) as held
      order by content_id is not null, created_at nulls first, id
      limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}
    `),
    db.execute<{ total: number }>(
      sql`select cast(count(*) as int) as total from (${held}) as held`,
    ),
  ]);
  return {
    rows: page.rows.map((row) =>
      toRow({ roleKey: row.role_key, contentId: row.content_id, contentType: row.content_type }),
    ),
    total: Number(counted.rows[0]?.total ?? 0),
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function assignmentsOfMany(
  db: NodePgDatabase,
  orgId: string,
  orgUserIds: string[],
): Promise<Map<string, AssignmentRow[]>> {
  const out = new Map<string, AssignmentRow[]>();
  if (orgUserIds.length === 0) {
    return out;
  }
  const rows = await db
    .select()
    .from(roleAssignments)
    .where(and(eq(roleAssignments.orgId, orgId), inArray(roleAssignments.orgUserId, orgUserIds)));
  for (const row of rows) {
    const list = out.get(row.orgUserId) ?? [];
    list.push(toRow(row));
    out.set(row.orgUserId, list);
  }
  return out;
}

type HolderRow = PersonRow & {
  org_user_id: string;
  role_key: string;
  content_id: string;
  content_type: ContentType;
  has_community_access: boolean | null;
};

export async function holderPage(
  db: DbExecutor,
  orgId: string,
  contentId: string,
  query: HolderPageQuery,
): Promise<Page<HolderRecord> & { contentType: ContentType | null }> {
  const { field, direction } = query.sort;
  const way = direction === "desc" ? sql`desc` : sql`asc`;
  const id = sql`listed.org_user_id`;
  const keys = query.roleNames.map((role) => role.key);
  const names = query.roleNames.map((role) => role.name);
  const order =
    field === "role"
      ? sql`lower(coalesce((
          select rn.name from unnest(${sql.param(keys)}::text[], ${sql.param(names)}::text[]) as rn(key, name)
          where rn.key = listed.role_key
        ), listed.role_key)) ${way}, ${id} ${way}`
      : personOrder(field, direction, id);
  const page = await listPage<HolderRow>(db, {
    listed: sql`
      select ra.org_user_id, ra.role_key, ra.content_id, ra.content_type,
        case when ra.content_type = 'community' then
          (${holdsRoleOn(holder, contentId, query.readers)}
            or ${holdsCommunity(holder.orgId, holder.id, sql`${contentId}`)})
        end as has_community_access,
        ${personColumns(holder)}
      from role_assignments ra
      join org_users ou on ou.org_id = ra.org_id and ou.id = ra.org_user_id
      ${personJoin(orgId, holder)}
      where ra.org_id = ${orgId} and ra.content_id = ${contentId}`,
    where: personSearch(query.search, "admin"),
    order,
    page: query.page,
    pageSize: query.pageSize,
    head: sql`(select ci.type from content_items ci
      where ci.org_id = ${orgId} and ci.id = ${contentId}) as content_type`,
  });
  return {
    rows: page.rows.map((row) => ({
      profile: profileFrom(row.org_user_id, row),
      roleKey: row.role_key,
      contentId: row.content_id,
      contentType: row.content_type,
      hasCommunityAccess: row.has_community_access,
    })),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
    contentType: (page.head.content_type as ContentType | null) ?? null,
  };
}

export async function holdersOf(
  db: NodePgDatabase,
  orgId: string,
  roleKeys: string[],
  contentId?: string,
): Promise<string[]> {
  if (roleKeys.length === 0) {
    return [];
  }
  const scope =
    contentId === undefined
      ? isNull(roleAssignments.contentId)
      : or(isNull(roleAssignments.contentId), eq(roleAssignments.contentId, contentId));
  const rows = await db
    .selectDistinct({ id: roleAssignments.orgUserId })
    .from(roleAssignments)
    .innerJoin(
      orgUsers,
      and(eq(orgUsers.orgId, roleAssignments.orgId), eq(orgUsers.id, roleAssignments.orgUserId)),
    )
    .where(
      and(
        eq(roleAssignments.orgId, orgId),
        inArray(roleAssignments.roleKey, roleKeys),
        eq(orgUsers.status, "active"),
        scope,
      ),
    );
  return rows.map((row) => row.id);
}

export async function setOrgRole(
  db: NodePgDatabase,
  orgId: string,
  orgUserId: string,
  roleKey: string | null,
  assignedBy: string,
): Promise<void> {
  await db
    .delete(roleAssignments)
    .where(
      and(
        eq(roleAssignments.orgId, orgId),
        eq(roleAssignments.orgUserId, orgUserId),
        isNull(roleAssignments.contentId),
      ),
    );
  if (roleKey !== null) {
    await db
      .insert(roleAssignments)
      .values({ orgId, orgUserId, roleKey, contentId: null, contentType: null, assignedBy });
  }
}

export async function setItemRole(
  db: NodePgDatabase,
  orgId: string,
  orgUserId: string,
  contentId: string,
  contentType: ContentType,
  roleKey: string,
  assignedBy: string,
): Promise<void> {
  await db
    .insert(roleAssignments)
    .values({ orgId, orgUserId, roleKey, contentId, contentType, assignedBy })
    .onConflictDoUpdate({
      target: [roleAssignments.orgId, roleAssignments.orgUserId, roleAssignments.contentId],
      set: { roleKey, assignedBy, createdAt: new Date() },
    });
}

export async function removeItemRole(
  db: NodePgDatabase,
  orgId: string,
  orgUserId: string,
  contentId: string,
): Promise<RoleAssignment | null> {
  const [row] = await db
    .delete(roleAssignments)
    .where(
      and(
        eq(roleAssignments.orgId, orgId),
        eq(roleAssignments.orgUserId, orgUserId),
        eq(roleAssignments.contentId, contentId),
      ),
    )
    .returning();
  return row ? toAssignment(row) : null;
}

export async function countHolders(
  db: NodePgDatabase,
  orgId: string,
  roleKey: string,
  contentType?: ContentType | "org",
): Promise<number> {
  const level =
    contentType === undefined
      ? undefined
      : contentType === "org"
        ? isNull(roleAssignments.contentId)
        : eq(roleAssignments.contentType, contentType);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(roleAssignments)
    .where(and(eq(roleAssignments.orgId, orgId), eq(roleAssignments.roleKey, roleKey), level));
  return row?.n ?? 0;
}

export async function holderCounts(
  db: NodePgDatabase,
  orgId: string,
  roleKeys: string[],
): Promise<Record<string, number>> {
  if (roleKeys.length === 0) {
    return {};
  }
  const rows = await db
    .select({
      roleKey: roleAssignments.roleKey,
      n: sql<number>`count(distinct ${roleAssignments.orgUserId})::int`,
    })
    .from(roleAssignments)
    .where(and(eq(roleAssignments.orgId, orgId), inArray(roleAssignments.roleKey, roleKeys)))
    .groupBy(roleAssignments.roleKey);
  return Object.fromEntries(rows.map((row) => [row.roleKey, row.n]));
}

export async function ownerOrgUserId(db: NodePgDatabase, orgId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: roleAssignments.orgUserId })
    .from(roleAssignments)
    .where(and(eq(roleAssignments.orgId, orgId), eq(roleAssignments.roleKey, OWNER_ROLE_KEY)))
    .limit(1);
  return row?.id ?? null;
}

export async function roleKeyUsage(
  db: NodePgDatabase,
): Promise<{ orgId: string; roleKey: string; level: string; count: number; stored: boolean }[]> {
  const result = await db.execute<{
    org_id: string;
    role_key: string;
    level: string;
    count: number;
    stored: boolean;
  }>(sql`
      select ra.org_id, ra.role_key, coalesce(ra.content_type, 'org') as level,
        count(*)::int as count,
        exists (select 1 from org_roles r where r.org_id = ra.org_id and r.key = ra.role_key) as stored
      from role_assignments ra
      group by ra.org_id, ra.role_key, coalesce(ra.content_type, 'org')
    `);
  return result.rows.map((row) => ({
    orgId: row.org_id,
    roleKey: row.role_key,
    level: row.level,
    count: row.count,
    stored: row.stored,
  }));
}

export async function lock(db: NodePgDatabase, keys: string[]): Promise<void> {
  for (const key of [...new Set(keys)].sort()) {
    await db.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
  }
}
