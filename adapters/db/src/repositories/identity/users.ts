import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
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
