import {
  and,
  asc,
  between,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  min,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type {
  AssetsRepository,
  AssetUsageReport,
  LibraryVideo,
  OrgVideoUsage,
} from "@headless-lms/core/assets";
import type { Asset, AssetKind, AssetSource, AssetStatus, Logger } from "@headless-lms/core/types";
import { assets, assetUsageReports } from "../schema/assets.js";
import { noopLogger } from "@headless-lms/core/shared/logger";
import type { DbExecutor } from "../client.js";
import { ConflictError } from "@headless-lms/core/shared/errors";
import { pgErrorFields, translateDbErrors } from "../sql/pg-errors.js";

type Row = typeof assets.$inferSelect;

const MINUTE_MS = 60_000;

function underWay() {
  return inArray(assets.status, ["pending", "processing"]);
}

function toAsset(row: Row): Asset {
  return {
    orgId: row.orgId,
    id: row.id,
    key: row.key,
    kind: row.kind as AssetKind,
    source: row.source as AssetSource,
    filename: row.filename,
    contentType: row.contentType,
    size: row.size,
    status: row.status as AssetStatus,
    uploadedBy: row.uploadedBy,
    contentId: row.contentId,
    host: row.host,
    durationSeconds: row.durationSeconds,
    failureReason: row.failureReason,
    processingPercent: row.processingPercent,
    uploadExpiresAt: row.uploadExpiresAt,
    checkedAt: row.checkedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class DrizzleAssetsRepository implements AssetsRepository {
  constructor(
    private readonly db: DbExecutor,
    private readonly logger: Logger = noopLogger,
  ) {}

  async insert(orgId: string, asset: Asset): Promise<Asset> {
    if (asset.orgId !== orgId) {
      throw new Error("asset org mismatch");
    }
    const [row] = await this.db
      .insert(assets)
      .values({
        id: asset.id,
        orgId: asset.orgId,
        key: asset.key,
        kind: asset.kind,
        source: asset.source,
        filename: asset.filename,
        contentType: asset.contentType,
        size: asset.size,
        status: asset.status,
        uploadedBy: asset.uploadedBy,
        contentId: asset.contentId,
        host: asset.host,
        durationSeconds: asset.durationSeconds,
        failureReason: asset.failureReason,
        processingPercent: asset.processingPercent,
        uploadExpiresAt: asset.uploadExpiresAt,
        checkedAt: asset.checkedAt,
        createdAt: new Date(asset.createdAt),
      })
      .returning();
    if (!row) {
      throw new Error("failed to insert asset");
    }
    return toAsset(row);
  }

  async findById(orgId: string, id: string): Promise<Asset | null> {
    const [row] = await this.db
      .select()
      .from(assets)
      .where(and(eq(assets.orgId, orgId), eq(assets.id, id)))
      .limit(1);
    return row ? toAsset(row) : null;
  }

  async findByIds(orgId: string, ids: string[]): Promise<Asset[]> {
    if (ids.length === 0) {
      return [];
    }
    const rows = await this.db
      .select()
      .from(assets)
      .where(and(eq(assets.orgId, orgId), inArray(assets.id, ids)));
    return rows.map(toAsset);
  }

  async markReady(
    orgId: string,
    id: string,
    patch: Pick<Asset, "key" | "kind" | "size" | "contentType">,
  ): Promise<Asset | null> {
    const [row] = await this.db
      .update(assets)
      .set({
        key: patch.key,
        kind: patch.kind,
        size: patch.size,
        contentType: patch.contentType,
        status: "ready",
      })
      .where(and(eq(assets.orgId, orgId), eq(assets.id, id), eq(assets.status, "pending")))
      .returning();
    return row ? toAsset(row) : null;
  }

  async delete(orgId: string, id: string): Promise<Asset | null> {
    try {
      const [row] = await this.db
        .delete(assets)
        .where(and(eq(assets.orgId, orgId), eq(assets.id, id)))
        .returning();
      return row ? toAsset(row) : null;
    } catch (err) {
      if (pgErrorFields(err)?.code === "23503") {
        throw Object.assign(new ConflictError("This file is still in use"), { cause: err });
      }
      throw err;
    }
  }

  async listMemberUploadsBefore(orgId: string, before: Date): Promise<Asset[]> {
    const rows = await this.db
      .select()
      .from(assets)
      .where(
        and(eq(assets.orgId, orgId), eq(assets.source, "member"), lt(assets.createdAt, before)),
      )
      .orderBy(asc(assets.createdAt));
    return rows.map(toAsset);
  }

  async heldKeys(orgId: string, keys: string[]): Promise<string[]> {
    if (keys.length === 0) {
      return [];
    }
    const rows = await this.db
      .select({ key: assets.key })
      .from(assets)
      .where(and(eq(assets.orgId, orgId), inArray(assets.key, keys)));
    return rows.map((r) => r.key);
  }

  libraryVideos(orgId: string): Promise<LibraryVideo[]> {
    return this.db
      .select({ host: assets.host, key: assets.key })
      .from(assets)
      .where(and(eq(assets.orgId, orgId), eq(assets.kind, "video"), eq(assets.source, "library")))
      .orderBy(asc(assets.id));
  }

  hostCounts(): Promise<{ host: string; count: number }[]> {
    return this.db.select({ host: assets.host, count: count() }).from(assets).groupBy(assets.host);
  }

  async markChecked(orgId: string, id: string, at: Date): Promise<void> {
    await this.db
      .update(assets)
      .set({ checkedAt: at, updatedAt: sql`${assets.updatedAt}` })
      .where(and(eq(assets.orgId, orgId), eq(assets.id, id)));
  }

  async startProcessing(
    orgId: string,
    id: string,
    patch: { key: string; percent: number | null },
  ): Promise<Asset | null> {
    const [row] = await this.db
      .update(assets)
      .set({ status: "processing", key: patch.key, processingPercent: patch.percent })
      .where(and(eq(assets.orgId, orgId), eq(assets.id, id), eq(assets.status, "pending")))
      .returning();
    return row ? toAsset(row) : null;
  }

  async raisePercent(orgId: string, id: string, percent: number): Promise<Asset | null> {
    const [row] = await this.db
      .update(assets)
      .set({ processingPercent: percent })
      .where(
        and(
          eq(assets.orgId, orgId),
          eq(assets.id, id),
          eq(assets.status, "processing"),
          or(isNull(assets.processingPercent), lt(assets.processingPercent, percent)),
        ),
      )
      .returning();
    return row ? toAsset(row) : null;
  }

  async replaceKey(orgId: string, id: string, key: string): Promise<void> {
    await this.db
      .update(assets)
      .set({ key })
      .where(and(eq(assets.orgId, orgId), eq(assets.id, id), underWay()));
  }

  async markVideoReady(
    orgId: string,
    id: string,
    patch: Pick<Asset, "key" | "size" | "contentType" | "durationSeconds">,
  ): Promise<Asset | null> {
    const [row] = await this.db
      .update(assets)
      .set({
        status: "ready",
        key: patch.key,
        size: patch.size,
        contentType: patch.contentType,
        durationSeconds: patch.durationSeconds,
        processingPercent: null,
      })
      .where(and(eq(assets.orgId, orgId), eq(assets.id, id), underWay()))
      .returning();
    return row ? toAsset(row) : null;
  }

  async markFailed(
    orgId: string,
    id: string,
    reason: string,
    fromReady: boolean,
  ): Promise<Asset | null> {
    const [row] = await this.db
      .update(assets)
      .set({ status: "failed", failureReason: reason, processingPercent: null })
      .where(
        and(
          eq(assets.orgId, orgId),
          eq(assets.id, id),
          fromReady ? or(underWay(), eq(assets.status, "ready")) : underWay(),
        ),
      )
      .returning();
    return row ? toAsset(row) : null;
  }

  async expireUpload(orgId: string, id: string, reason: string): Promise<Asset | null> {
    const [row] = await this.db
      .update(assets)
      .set({ status: "failed", failureReason: reason, processingPercent: null })
      .where(and(eq(assets.orgId, orgId), eq(assets.id, id), eq(assets.status, "pending")))
      .returning();
    return row ? toAsset(row) : null;
  }

  dueVideos(
    now: Date,
    perHost: number,
    neverAsked: string,
  ): Promise<{ orgId: string; id: string; host: string }[]> {
    const ago = (minutes: number) => new Date(now.getTime() - minutes * MINUTE_MS);
    const lastChecked = sql<Date>`coalesce(${assets.checkedAt}, ${assets.createdAt})`;
    const notCheckedFor = (minutes: number) => sql`${lastChecked} <= ${ago(minutes)}`;
    const due = this.db
      .select({
        orgId: assets.orgId,
        id: assets.id,
        host: assets.host,
        lastChecked: lastChecked.as("last_checked"),
        position:
          sql<number>`row_number() over (partition by ${assets.host} order by ${lastChecked}, ${assets.id})`.as(
            "position",
          ),
      })
      .from(assets)
      .where(
        and(
          ne(assets.host, neverAsked),
          underWay(),
          or(
            and(eq(assets.status, "processing"), gt(assets.createdAt, ago(30)), notCheckedFor(1)),
            and(eq(assets.status, "processing"), lte(assets.createdAt, ago(30)), notCheckedFor(5)),
            and(eq(assets.status, "pending"), notCheckedFor(15)),
          ),
        ),
      )
      .as("due");
    return this.db
      .select({ orgId: due.orgId, id: due.id, host: due.host })
      .from(due)
      .where(lte(due.position, perHost))
      .orderBy(due.lastChecked, due.id);
  }

  async findByHostKey(host: string, key: string): Promise<Asset | null> {
    const [row] = await this.db
      .select()
      .from(assets)
      .where(and(eq(assets.host, host), eq(assets.key, key)))
      .orderBy(asc(assets.createdAt), asc(assets.id))
      .limit(1);
    return row ? toAsset(row) : null;
  }

  videoUsageByOrg(host: string, day: string): Promise<OrgVideoUsage[]> {
    const ready = this.db
      .select({
        orgId: assets.orgId,
        videos: count().as("videos"),
        storedSeconds: sql`sum(${assets.durationSeconds})`.as("stored_seconds"),
        storedBytes: sql`sum(${assets.size})`.as("stored_bytes"),
      })
      .from(assets)
      .where(
        and(
          eq(assets.host, host),
          eq(assets.kind, "video"),
          eq(assets.source, "library"),
          eq(assets.status, "ready"),
        ),
      )
      .groupBy(assets.orgId)
      .as("ready");
    const daysBefore = (days: number) => sql`${day}::date - ${days}::int`;
    const last = this.db
      .selectDistinct({ orgId: assetUsageReports.orgId })
      .from(assetUsageReports)
      .where(
        and(
          eq(assetUsageReports.host, host),
          between(assetUsageReports.day, daysBefore(2), daysBefore(1)),
          or(
            gt(assetUsageReports.videos, 0),
            and(
              eq(assetUsageReports.day, daysBefore(1)),
              gt(assetUsageReports.providerDeliveredSeconds, 0),
            ),
          ),
        ),
      )
      .as("last");
    const orgId = sql<string>`coalesce(${ready.orgId}, ${last.orgId})`;
    return this.db
      .select({
        orgId,
        videos: sql`coalesce(${ready.videos}, 0)`.mapWith(Number),
        storedSeconds: sql`coalesce(${ready.storedSeconds}, 0)`.mapWith(Number),
        storedBytes: sql`coalesce(${ready.storedBytes}, 0)`.mapWith(Number),
      })
      .from(ready)
      .fullJoin(last, eq(last.orgId, ready.orgId))
      .where(
        notExists(
          this.db
            .select({ orgId: assetUsageReports.orgId })
            .from(assetUsageReports)
            .where(
              and(
                eq(assetUsageReports.orgId, orgId),
                eq(assetUsageReports.host, host),
                eq(assetUsageReports.day, day),
              ),
            ),
        ),
      )
      .orderBy(orgId);
  }

  async insertUsageReport(report: AssetUsageReport): Promise<boolean> {
    const { provider, ...stored } = report;
    const rows = await this.db
      .insert(assetUsageReports)
      .values({
        ...stored,
        providerDeliveredSeconds: provider.deliveredSeconds,
        providerStoredSeconds: provider.storedSeconds,
        providerStoredBytes: provider.storedBytes,
      })
      .onConflictDoNothing()
      .returning({ orgId: assetUsageReports.orgId });
    return rows.length > 0;
  }

  async firstUsageDay(host: string): Promise<string | null> {
    const [row] = await this.db
      .select({ day: min(assetUsageReports.day) })
      .from(assetUsageReports)
      .where(eq(assetUsageReports.host, host));
    return row?.day ?? null;
  }

  async reportedUsageDays(host: string, from: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ day: assetUsageReports.day })
      .from(assetUsageReports)
      .where(and(eq(assetUsageReports.host, host), gte(assetUsageReports.day, from)))
      .orderBy(asc(assetUsageReports.day));
    return rows.map(({ day }) => day);
  }

  async unreadUsage(host: string, day: string): Promise<AssetUsageReport[]> {
    const rows = await this.db
      .select()
      .from(assetUsageReports)
      .where(
        and(
          eq(assetUsageReports.host, host),
          eq(assetUsageReports.day, day),
          eq(assetUsageReports.providerRead, false),
        ),
      )
      .orderBy(asc(assetUsageReports.orgId));
    return rows.map((row) => ({
      orgId: row.orgId,
      host: row.host,
      day: row.day,
      videos: row.videos,
      storedSeconds: row.storedSeconds,
      storedBytes: row.storedBytes,
      provider: {
        deliveredSeconds: row.providerDeliveredSeconds,
        storedSeconds: row.providerStoredSeconds,
        storedBytes: row.providerStoredBytes,
      },
      providerRead: row.providerRead,
    }));
  }

  async markUsageRead(report: AssetUsageReport): Promise<boolean> {
    const { orgId, host, day, provider } = report;
    const rows = await this.db
      .update(assetUsageReports)
      .set({
        providerDeliveredSeconds: provider.deliveredSeconds,
        providerStoredSeconds: provider.storedSeconds,
        providerStoredBytes: provider.storedBytes,
        providerRead: true,
      })
      .where(
        and(
          eq(assetUsageReports.orgId, orgId),
          eq(assetUsageReports.host, host),
          eq(assetUsageReports.day, day),
          eq(assetUsageReports.providerRead, false),
        ),
      )
      .returning({ orgId: assetUsageReports.orgId });
    return rows.length > 0;
  }
}
translateDbErrors(DrizzleAssetsRepository);
