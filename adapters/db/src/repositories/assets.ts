import { and, asc, count, eq, inArray, lt } from "drizzle-orm";
import type { AssetsRepository } from "@headless-lms/core/assets";
import type { Asset, AssetKind, AssetSource, AssetStatus, Logger } from "@headless-lms/core/types";
import { assets } from "../schema/assets.js";
import { noopLogger } from "@headless-lms/core/shared/logger";
import type { DbExecutor } from "../client.js";
import { ConflictError } from "@headless-lms/core/shared/errors";
import { pgErrorFields, translateDbErrors } from "../sql/pg-errors.js";

type Row = typeof assets.$inferSelect;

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

  async delete(orgId: string, id: string): Promise<boolean> {
    try {
      const deleted = await this.db
        .delete(assets)
        .where(and(eq(assets.orgId, orgId), eq(assets.id, id)))
        .returning({ id: assets.id });
      return deleted.length > 0;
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

  hostCounts(): Promise<{ host: string; count: number }[]> {
    return this.db.select({ host: assets.host, count: count() }).from(assets).groupBy(assets.host);
  }
}
translateDbErrors(DrizzleAssetsRepository);
