import { and, asc, count, desc, eq, gte, inArray } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { NewDevice } from "@headless-lms/core/identity";
import type { DevicesQuery, DeviceView, Logger, Page } from "@headless-lms/core/types";
import { parseSort } from "@headless-lms/core/schemas";
import { devices } from "../../schema/identity.js";

type Row = typeof devices.$inferSelect;

function toDevice(row: Row): DeviceView {
  return {
    id: row.id,
    provider: row.provider,
    token: row.token,
    p256dh: row.p256dh,
    auth: row.auth,
    appId: row.appId,
    environment: row.environment,
    lastSeenAt: row.lastSeenAt,
  };
}

export async function upsertDevice(
  db: NodePgDatabase,
  logger: Logger,
  orgId: string,
  device: NewDevice,
  at: Date,
): Promise<DeviceView> {
  const [row] = await db
    .insert(devices)
    .values({ orgId, ...device, createdAt: at, lastSeenAt: at })
    .onConflictDoUpdate({
      target: [devices.orgId, devices.provider, devices.token],
      set: {
        userId: device.userId,
        p256dh: device.p256dh,
        auth: device.auth,
        appId: device.appId,
        environment: device.environment,
        lastSeenAt: at,
      },
    })
    .returning();
  if (!row) {
    throw new Error("device upsert returned no row");
  }
  logger.debug("device upserted", { orgId, deviceId: row.id });
  return toDevice(row);
}

export async function findDevices(
  db: NodePgDatabase,
  orgId: string,
  userId: string,
  since: Date | null,
): Promise<DeviceView[]> {
  const conditions = [eq(devices.orgId, orgId), eq(devices.userId, userId)];
  if (since) {
    conditions.push(gte(devices.lastSeenAt, since));
  }
  const rows = await db
    .select()
    .from(devices)
    .where(and(...conditions))
    .orderBy(desc(devices.lastSeenAt), asc(devices.id));
  return rows.map(toDevice);
}

export async function findDevicePage(
  db: NodePgDatabase,
  orgId: string,
  userId: string,
  query: DevicesQuery,
): Promise<Page<DeviceView>> {
  const where = and(eq(devices.orgId, orgId), eq(devices.userId, userId));
  const { field, direction } = parseSort(query.sort ?? "-lastSeenAt");
  const order = direction === "desc" ? desc : asc;
  const column = { lastSeenAt: devices.lastSeenAt, createdAt: devices.createdAt }[field];
  const [rows, [{ total } = { total: 0 }]] = await Promise.all([
    db
      .select()
      .from(devices)
      .where(where)
      .orderBy(order(column), order(devices.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ total: count() }).from(devices).where(where),
  ]);
  return { rows: rows.map(toDevice), total, page: query.page, pageSize: query.pageSize };
}

export async function findUsersWithDevices(
  db: NodePgDatabase,
  orgId: string,
  userIds: string[],
  since: Date,
): Promise<string[]> {
  if (userIds.length === 0) {
    return [];
  }
  const rows = await db
    .selectDistinct({ userId: devices.userId })
    .from(devices)
    .where(
      and(
        eq(devices.orgId, orgId),
        inArray(devices.userId, userIds),
        gte(devices.lastSeenAt, since),
      ),
    );
  return rows.map((row) => row.userId);
}

export async function deleteOwnDevice(
  db: NodePgDatabase,
  orgId: string,
  userId: string,
  deviceId: string,
): Promise<boolean> {
  const deleted = await db
    .delete(devices)
    .where(and(eq(devices.orgId, orgId), eq(devices.userId, userId), eq(devices.id, deviceId)))
    .returning({ id: devices.id });
  return deleted.length > 0;
}

export async function deleteDevices(
  db: NodePgDatabase,
  orgId: string,
  deviceIds: string[],
): Promise<void> {
  if (deviceIds.length === 0) {
    return;
  }
  await db.delete(devices).where(and(eq(devices.orgId, orgId), inArray(devices.id, deviceIds)));
}
