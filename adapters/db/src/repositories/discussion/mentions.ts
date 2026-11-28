import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import type { DbExecutor } from "../../client.js";
import type { Logger, MentionItemType } from "@headless-lms/core/types";
import { mentions } from "../../schema/discussion.js";

export async function mentionsOfItem(
  db: DbExecutor,
  orgId: string,
  itemType: MentionItemType,
  itemId: string,
): Promise<string[]> {
  const rows = await db
    .select({ orgUserId: mentions.orgUserId })
    .from(mentions)
    .where(item(orgId, itemType, itemId))
    .orderBy(asc(mentions.createdAt), asc(mentions.orgUserId));
  return rows.map((row) => row.orgUserId);
}

export async function mentionsForItems(
  db: DbExecutor,
  orgId: string,
  itemType: MentionItemType,
  itemIds: string[],
): Promise<Record<string, string[]>> {
  if (itemIds.length === 0) {
    return {};
  }
  const rows = await db
    .select({ itemId: mentions.itemId, orgUserId: mentions.orgUserId })
    .from(mentions)
    .where(
      and(
        eq(mentions.orgId, orgId),
        eq(mentions.itemType, itemType),
        inArray(mentions.itemId, itemIds),
      ),
    )
    .orderBy(asc(mentions.itemId), asc(mentions.createdAt), asc(mentions.orgUserId));
  const byItem: Record<string, string[]> = {};
  for (const row of rows) {
    (byItem[row.itemId] ??= []).push(row.orgUserId);
  }
  return byItem;
}

export async function syncMentions(
  db: DbExecutor,
  logger: Logger,
  orgId: string,
  itemType: MentionItemType,
  itemId: string,
  orgUserIds: string[],
  at: Date,
): Promise<string[]> {
  const where = item(orgId, itemType, itemId);
  await db
    .delete(mentions)
    .where(orgUserIds.length > 0 ? and(where, notInArray(mentions.orgUserId, orgUserIds)) : where);
  if (orgUserIds.length === 0) {
    return [];
  }
  const added = await db
    .insert(mentions)
    .values(orgUserIds.map((orgUserId) => ({ orgId, itemType, itemId, orgUserId, createdAt: at })))
    .onConflictDoNothing()
    .returning({ orgUserId: mentions.orgUserId });
  logger.debug("mentions synced", { orgId, itemType, itemId, added: added.length });
  return added.map((row) => row.orgUserId);
}

export async function removeMentions(
  db: DbExecutor,
  orgId: string,
  itemType: MentionItemType,
  itemId: string,
): Promise<void> {
  await db.delete(mentions).where(item(orgId, itemType, itemId));
}

function item(orgId: string, itemType: MentionItemType, itemId: string) {
  return and(
    eq(mentions.orgId, orgId),
    eq(mentions.itemType, itemType),
    eq(mentions.itemId, itemId),
  );
}
