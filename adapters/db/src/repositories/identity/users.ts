import { and, eq, getTableColumns, or, sql, type SQL } from "drizzle-orm";
import { contains } from "../contains.js";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { UserDetails, UserIdsQuery, UserSort } from "@headless-lms/core/identity";
import { userProfiles, users } from "../../schema/identity.js";
import { user } from "../../schema/better-auth.js";

function idIn(ids: string[]): SQL {
  return sql`${users.id} = any(${sql.param(ids)}::text[])`;
}

const shownName = sql`coalesce(nullif(trim(${userProfiles.displayName}), ''), nullif(trim(concat_ws(' ', ${users.firstName}, ${users.lastName})), ''))`;

function orderOf(sort: UserSort | undefined): SQL[] {
  const descending = sort?.startsWith("-") ?? false;
  const direction = descending ? sql`desc nulls last` : sql`asc nulls last`;
  const by = (column: SQL | AnyPgColumn) => sql`${column} ${direction}`;
  switch (sort?.replace(/^-/, "")) {
    case "firstName":
      return [by(users.firstName), by(users.lastName)];
    case "lastName":
      return [by(users.lastName), by(users.firstName)];
    case "email":
      return [by(users.email)];
    case "displayName":
      return [by(shownName)];
    default:
      return [];
  }
}

export async function findUsersByIds(db: NodePgDatabase, ids: string[]): Promise<UserDetails[]> {
  if (ids.length === 0) {
    return [];
  }
  const rows = await db
    .select({
      ...getTableColumns(users),
      image: user.image,
      displayName: userProfiles.displayName,
      headline: userProfiles.headline,
      bio: userProfiles.bio,
      imageAssetOrgId: userProfiles.imageAssetOrgId,
      imageAssetId: userProfiles.imageAssetId,
    })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .leftJoin(user, eq(user.id, users.externalId))
    .where(idIn(ids));
  return rows.map((row) => ({
    ...row,
    image: row.image ?? null,
    displayName: row.displayName ?? null,
    headline: row.headline ?? null,
    bio: row.bio ?? null,
    imageAssetOrgId: row.imageAssetOrgId ?? null,
    imageAssetId: row.imageAssetId ?? null,
  }));
}

export async function findUserIds(db: NodePgDatabase, query: UserIdsQuery): Promise<string[]> {
  if (query.ids.length === 0) {
    return [];
  }
  const search = query.search;
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(
      and(
        idIn(query.ids),
        search
          ? or(
              contains(users.firstName, search),
              contains(users.lastName, search),
              contains(users.email, search),
              contains(userProfiles.displayName, search),
              contains(sql`concat_ws(' ', ${users.firstName}, ${users.lastName})`, search),
            )
          : undefined,
      ),
    )
    .orderBy(...orderOf(query.sort), users.id);
  return rows.map((row) => row.id);
}

export async function assetsInUse(
  db: NodePgDatabase,
  orgId: string,
  assetIds: string[],
): Promise<string[]> {
  if (assetIds.length === 0) {
    return [];
  }
  const rows = await db
    .selectDistinct({ assetId: userProfiles.imageAssetId })
    .from(userProfiles)
    .where(
      and(
        eq(userProfiles.imageAssetOrgId, orgId),
        sql`${userProfiles.imageAssetId} = any(${sql.param(assetIds)}::text[])`,
      ),
    );
  return rows.flatMap((row) => (row.assetId ? [row.assetId] : []));
}
