import { and, eq, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type {
  NewDelivery,
  NewNotification,
  NotificationsAbout,
  NotifiedFilter,
} from "@headless-lms/core/automations";
import type {
  Delivery,
  NotificationFilter,
  StoredNotification,
  SubjectRef,
} from "@headless-lms/core/types";
import type { DbExecutor } from "../../client.js";
import { notificationDeliveries, notifications } from "../../schema/automations.js";
import { notificationFilter } from "../../sql/notification-filter.js";

const n = notifications;
const d = notificationDeliveries;

type NotificationRow = typeof notifications.$inferSelect;
type DeliveryRow = typeof notificationDeliveries.$inferSelect;

function ref(type: string | null, id: string | null): SubjectRef | null {
  return type && id ? { type: type as SubjectRef["type"], id } : null;
}

function toStored(row: NotificationRow): StoredNotification {
  return {
    id: row.id,
    orgId: row.orgId,
    userId: row.userId,
    type: row.type,
    scope: row.scope,
    reasons: row.reasons,
    matchedReason: row.matchedReason,
    category: row.category,
    communityId: row.communityId,
    spaceId: row.spaceId,
    actorId: row.actorId,
    subject: ref(row.subjectType, row.subjectId),
    parent: ref(row.parentType, row.parentId),
    display: row.display,
    createdAt: row.createdAt,
  };
}

function toDelivery(row: DeliveryRow): Delivery {
  return {
    id: row.id,
    notificationId: row.notificationId,
    channel: row.channel,
    status: row.status,
    lastError: row.lastError,
    createdAt: row.createdAt,
    sentAt: row.sentAt,
  };
}

function listed(orgId: string, userId: string, filter: NotificationFilter): SQL[] {
  return [
    eq(n.orgId, orgId),
    eq(n.userId, userId),
    eq(n.inApp, true),
    ...notificationFilter(
      {
        communityId: sql`${n.communityId}`,
        category: sql`${n.category}`,
        reasons: sql`${n.reasons}`,
        type: sql`${n.type}`,
        readAt: sql`${n.readAt}`,
      },
      filter,
    ),
  ];
}

export async function insertNotifications(
  db: DbExecutor,
  orgId: string,
  rows: NewNotification[],
  deliveries: NewDelivery[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(n)
      .values(
        rows.map((row) => ({
          orgId,
          id: row.id,
          userId: row.userId,
          sourceEventId: row.sourceEventId,
          type: row.type,
          scope: row.scope,
          reasons: row.reasons,
          matchedReason: row.matchedReason,
          category: row.category,
          communityId: row.communityId,
          spaceId: row.spaceId,
          actorId: row.actorId,
          subjectType: row.subject?.type ?? null,
          subjectId: row.subject?.id ?? null,
          parentType: row.parent?.type ?? null,
          parentId: row.parent?.id ?? null,
          display: row.display,
          inApp: row.inApp,
          createdAt: row.createdAt,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: n.id });
    const kept = new Set(inserted.map((row) => row.id));
    const pending = deliveries.filter((delivery) => kept.has(delivery.notificationId));
    if (pending.length === 0) {
      return;
    }
    await tx
      .insert(d)
      .values(
        pending.map((delivery) => ({
          orgId,
          id: delivery.id,
          notificationId: delivery.notificationId,
          channel: delivery.channel,
          status: "pending" as const,
        })),
      )
      .onConflictDoNothing();
  });
}

export async function usersNotified(
  db: DbExecutor,
  orgId: string,
  filter: NotifiedFilter,
): Promise<string[]> {
  if (filter.userIds.length === 0 || filter.subjectIds.length === 0) {
    return [];
  }
  const rows = await db
    .selectDistinct({ userId: n.userId })
    .from(n)
    .where(
      and(
        eq(n.orgId, orgId),
        sql`${n.userId} = any(${sql.param(filter.userIds)}::text[])`,
        inArray(n.type, filter.types),
        inArray(n.subjectId, filter.subjectIds),
        filter.before ? lt(n.createdAt, filter.before) : undefined,
      ),
    );
  return rows.map((row) => row.userId);
}

export function pendingDeliveriesForEvent(
  db: DbExecutor,
  orgId: string,
  sourceEventId: string,
): Promise<{ id: string }[]> {
  return db
    .select({ id: d.id })
    .from(d)
    .innerJoin(n, and(eq(n.orgId, d.orgId), eq(n.id, d.notificationId)))
    .where(and(eq(n.orgId, orgId), eq(n.sourceEventId, sourceEventId), eq(d.status, "pending")))
    .orderBy(d.id);
}

export async function findDelivery(
  db: DbExecutor,
  orgId: string,
  deliveryId: string,
): Promise<{ delivery: Delivery; notification: StoredNotification } | null> {
  const [row] = await db
    .select({ delivery: d, notification: n })
    .from(d)
    .innerJoin(n, and(eq(n.orgId, d.orgId), eq(n.id, d.notificationId)))
    .where(and(eq(d.orgId, orgId), eq(d.id, deliveryId)))
    .limit(1);
  return row
    ? { delivery: toDelivery(row.delivery), notification: toStored(row.notification) }
    : null;
}

function openDelivery(): SQL {
  return or(eq(d.status, "pending"), eq(d.status, "sending"))!;
}

export async function claimDelivery(
  db: DbExecutor,
  orgId: string,
  deliveryId: string,
): Promise<boolean> {
  const rows = await db
    .update(d)
    .set({ status: "sending" })
    .where(and(eq(d.orgId, orgId), eq(d.id, deliveryId), eq(d.status, "pending")))
    .returning({ id: d.id });
  return rows.length > 0;
}

export async function markDeliverySent(
  db: DbExecutor,
  orgId: string,
  deliveryId: string,
  at: Date,
): Promise<void> {
  await db
    .update(d)
    .set({ status: "sent", sentAt: at })
    .where(and(eq(d.orgId, orgId), eq(d.id, deliveryId), openDelivery()));
}

export async function recordDeliveryError(
  db: DbExecutor,
  orgId: string,
  deliveryId: string,
  error: string,
): Promise<void> {
  await db
    .update(d)
    .set({ status: "pending", lastError: error })
    .where(and(eq(d.orgId, orgId), eq(d.id, deliveryId), openDelivery()));
}

export async function markDeliveryFailed(
  db: DbExecutor,
  orgId: string,
  deliveryId: string,
  error: string,
): Promise<void> {
  await db
    .update(d)
    .set({ status: "failed", lastError: error })
    .where(and(eq(d.orgId, orgId), eq(d.id, deliveryId), openDelivery()));
}

export async function markRead(
  db: DbExecutor,
  orgId: string,
  userId: string,
  notificationId: string,
  at: Date,
): Promise<boolean> {
  const rows = await db
    .update(n)
    .set({ readAt: sql`coalesce(${n.readAt}, ${at.toISOString()}::timestamptz)` })
    .where(
      and(eq(n.orgId, orgId), eq(n.userId, userId), eq(n.id, notificationId), eq(n.inApp, true)),
    )
    .returning({ id: n.id });
  return rows.length > 0;
}

export async function markAllRead(
  db: DbExecutor,
  orgId: string,
  userId: string,
  filter: NotificationFilter,
  at: Date,
): Promise<number> {
  const rows = await db
    .update(n)
    .set({ readAt: at })
    .where(and(...listed(orgId, userId, filter), isNull(n.readAt)))
    .returning({ id: n.id });
  return rows.length;
}

function about(orgId: string, userId: string, about: NotificationsAbout): SQL[] {
  return [
    eq(n.orgId, orgId),
    eq(n.userId, userId),
    eq(n.inApp, true),
    isNull(n.readAt),
    eq(n.type, about.type),
    ...(about.subject
      ? [eq(n.subjectType, about.subject.type), eq(n.subjectId, about.subject.id)]
      : []),
    ...(about.parent ? [eq(n.parentType, about.parent.type), eq(n.parentId, about.parent.id)] : []),
    ...(about.subjectIds ? [inArray(n.subjectId, about.subjectIds)] : []),
  ];
}

export async function unreadSubjectIds(
  db: DbExecutor,
  orgId: string,
  userId: string,
  filter: NotificationsAbout,
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ subjectId: n.subjectId })
    .from(n)
    .where(and(...about(orgId, userId, filter), isNotNull(n.subjectId)));
  return rows.flatMap((row) => (row.subjectId ? [row.subjectId] : []));
}

export async function markReadAbout(
  db: DbExecutor,
  orgId: string,
  userId: string,
  filter: NotificationsAbout,
  at: Date,
): Promise<number> {
  if (filter.subjectIds?.length === 0) {
    return 0;
  }
  const rows = await db
    .update(n)
    .set({ readAt: at })
    .where(and(...about(orgId, userId, filter)))
    .returning({ id: n.id });
  return rows.length;
}
