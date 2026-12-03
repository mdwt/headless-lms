import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { AssetUse } from "@headless-lms/core/types";
import { userProfiles } from "../../schema/identity.js";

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

export async function assetUses(
  db: NodePgDatabase,
  orgId: string,
  assetId: string,
): Promise<AssetUse[]> {
  const [row] = await db
    .select({ assetId: userProfiles.imageAssetId })
    .from(userProfiles)
    .where(and(eq(userProfiles.imageAssetOrgId, orgId), eq(userProfiles.imageAssetId, assetId)))
    .limit(1);
  return row ? [{ kind: "profile_photo", item: null }] : [];
}
