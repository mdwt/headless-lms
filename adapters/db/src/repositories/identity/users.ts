import { and, eq, getTableColumns, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { UserDetails } from "@headless-lms/core/identity";
import { userProfiles, users } from "../../schema/identity.js";
import { user } from "../../schema/better-auth.js";

function idIn(ids: string[]): SQL {
  return sql`${users.id} = any(${sql.param(ids)}::text[])`;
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
