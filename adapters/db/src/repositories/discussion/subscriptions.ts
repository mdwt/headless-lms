import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";
import type { DbExecutor } from "../../client.js";
import type { Logger, Subscription, SubscriptionItemType } from "@headless-lms/core/types";
import { subscriptions } from "../../schema/discussion.js";

type SubscriptionRow = typeof subscriptions.$inferSelect;

function toSubscription(row: SubscriptionRow): Subscription {
  return {
    orgId: row.orgId,
    orgUserId: row.orgUserId,
    itemType: row.itemType,
    itemId: row.itemId,
    state: row.state,
    mutedUntil: row.mutedUntil,
    createdAt: row.createdAt,
  };
}

export async function upsertSubscription(
  db: DbExecutor,
  logger: Logger,
  orgId: string,
  subscription: Subscription,
): Promise<void> {
  await db
    .insert(subscriptions)
    .values({
      orgId,
      orgUserId: subscription.orgUserId,
      itemType: subscription.itemType,
      itemId: subscription.itemId,
      state: subscription.state,
      mutedUntil: subscription.mutedUntil,
      createdAt: subscription.createdAt,
    })
    .onConflictDoUpdate({
      target: [
        subscriptions.orgId,
        subscriptions.orgUserId,
        subscriptions.itemType,
        subscriptions.itemId,
      ],
      set: { state: subscription.state, mutedUntil: subscription.mutedUntil },
    });
  logger.debug("subscription stored", {
    orgId,
    itemType: subscription.itemType,
    itemId: subscription.itemId,
  });
}

export async function removeSubscription(
  db: DbExecutor,
  orgId: string,
  orgUserId: string,
  itemType: SubscriptionItemType,
  itemId: string,
): Promise<void> {
  await db
    .delete(subscriptions)
    .where(
      and(
        eq(subscriptions.orgId, orgId),
        eq(subscriptions.orgUserId, orgUserId),
        eq(subscriptions.itemType, itemType),
        eq(subscriptions.itemId, itemId),
      ),
    );
}

export async function subscriptionsForViewer(
  db: DbExecutor,
  orgId: string,
  orgUserId: string,
  itemType: SubscriptionItemType,
  itemIds: string[],
): Promise<Subscription[]> {
  if (itemIds.length === 0) {
    return [];
  }
  const rows = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.orgId, orgId),
        eq(subscriptions.orgUserId, orgUserId),
        eq(subscriptions.itemType, itemType),
        inArray(subscriptions.itemId, itemIds),
      ),
    );
  return rows.map(toSubscription);
}

export async function subscriptionsOfItem(
  db: DbExecutor,
  orgId: string,
  itemType: SubscriptionItemType,
  itemId: string,
): Promise<Subscription[]> {
  const rows = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.orgId, orgId),
        eq(subscriptions.itemType, itemType),
        eq(subscriptions.itemId, itemId),
      ),
    );
  return rows.map(toSubscription);
}

export async function followerIds(
  db: DbExecutor,
  orgId: string,
  postId: string,
): Promise<string[]> {
  const rows = await db
    .select({ orgUserId: subscriptions.orgUserId })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.orgId, orgId),
        eq(subscriptions.itemType, "post"),
        eq(subscriptions.itemId, postId),
        eq(subscriptions.state, "following"),
      ),
    );
  return rows.map((row) => row.orgUserId);
}

export async function mutedAmong(
  db: DbExecutor,
  orgId: string,
  itemType: SubscriptionItemType,
  itemId: string,
  orgUserIds: string[],
  at: Date,
): Promise<string[]> {
  if (orgUserIds.length === 0) {
    return [];
  }
  const rows = await db
    .select({ orgUserId: subscriptions.orgUserId })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.orgId, orgId),
        eq(subscriptions.itemType, itemType),
        eq(subscriptions.itemId, itemId),
        eq(subscriptions.state, "muted"),
        inArray(subscriptions.orgUserId, orgUserIds),
        or(isNull(subscriptions.mutedUntil), gt(subscriptions.mutedUntil, at)),
      ),
    );
  return rows.map((row) => row.orgUserId);
}
