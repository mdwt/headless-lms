import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { SettingKey } from "@headless-lms/core/identity";
import type { Logger, StoredSetting } from "@headless-lms/core/types";
import { genId } from "@headless-lms/core/shared/id";
import { notificationSettings } from "../../schema/identity.js";

const ns = notificationSettings;
const communityKey = sql`coalesce(${ns.communityId}, '')`;
const spaceKey = sql`coalesce(${ns.spaceId}, '')`;

function matchesKey(key: SettingKey): SQL {
  return sql`(${communityKey} = ${key.communityId ?? ""} and ${spaceKey} = ${key.spaceId ?? ""} and ${ns.category} = ${key.category} and ${ns.channel} = ${key.channel})`;
}

export async function findSettings(
  db: NodePgDatabase,
  orgId: string,
  userIds: string[],
  communityId: string | null,
  categories: string[] | null,
): Promise<(StoredSetting & { userId: string })[]> {
  if (userIds.length === 0) {
    return [];
  }
  const conditions = [
    eq(ns.orgId, orgId),
    inArray(ns.userId, userIds),
    sql`${communityKey} = ${communityId ?? ""}`,
  ];
  if (categories !== null) {
    if (categories.length === 0) {
      return [];
    }
    conditions.push(inArray(ns.category, categories));
  }
  return db
    .select({
      userId: ns.userId,
      communityId: ns.communityId,
      spaceId: ns.spaceId,
      category: ns.category,
      channel: ns.channel,
      enabled: ns.enabled,
    })
    .from(ns)
    .where(and(...conditions));
}

export async function applySettings(
  db: NodePgDatabase,
  logger: Logger,
  orgId: string,
  userId: string,
  upserts: (SettingKey & { enabled: boolean })[],
  deletes: SettingKey[],
  at: Date,
): Promise<void> {
  if (upserts.length === 0 && deletes.length === 0) {
    return;
  }
  await db.transaction(async (tx) => {
    if (deletes.length > 0) {
      await tx
        .delete(ns)
        .where(
          and(
            eq(ns.orgId, orgId),
            eq(ns.userId, userId),
            sql`(${sql.join(deletes.map(matchesKey), sql` or `)})`,
          ),
        );
    }
    if (upserts.length > 0) {
      const rows = upserts.map(
        (row) =>
          sql`(${orgId}, ${genId("notificationSetting")}, ${userId}, ${row.communityId}, ${row.spaceId}, ${row.category}, ${row.channel}, ${row.enabled}, ${at.toISOString()}::timestamptz)`,
      );
      await tx.execute(
        sql`insert into notification_settings (org_id, id, user_id, community_id, space_id, category, channel, enabled, updated_at) values ${sql.join(rows, sql`, `)} on conflict (org_id, user_id, coalesce(community_id, ''), coalesce(space_id, ''), category, channel) do update set enabled = excluded.enabled, updated_at = excluded.updated_at`,
      );
    }
  });
  logger.debug("notification settings applied", {
    orgId,
    userId,
    upserts: upserts.length,
    deletes: deletes.length,
  });
}

export async function findSwitchedOn(
  db: NodePgDatabase,
  orgId: string,
  communityId: string,
  category: string,
  spaceId: string | null,
): Promise<string[]> {
  const levels = spaceId === null ? [""] : [spaceId, ""];
  const rows = await db
    .selectDistinct({ userId: ns.userId })
    .from(ns)
    .where(
      and(
        eq(ns.orgId, orgId),
        sql`${communityKey} = ${communityId}`,
        eq(ns.category, category),
        sql`${spaceKey} in (${sql.join(
          levels.map((level) => sql`${level}`),
          sql`, `,
        )})`,
        sql`${ns.enabled}`,
      ),
    );
  return rows.map((row) => row.userId);
}
