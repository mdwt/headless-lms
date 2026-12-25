import { sql, type SQL } from "drizzle-orm";
import {
  STORAGE_HOST,
  type AssetLinks,
  type AssetScope,
  type AssetsQueries,
  type AssetsService,
} from "@headless-lms/core/assets";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  AssetDetail,
  AssetListItem,
  AssetSort,
  AssetUse,
  AssetsQuery,
  Page,
} from "@headless-lms/core/types";
import { contains } from "../sql/contains.js";
import type { QueryDb } from "./db.js";
import { isLibraryVideo, nullWhenRefused } from "./file-links.js";
import { textArray, toDate } from "../sql/values.js";
import { pagedSelect, toPage, type Counted, type PageRequest } from "./page.js";
import { translateDbErrors } from "../sql/pg-errors.js";

export interface AssetsQueryPorts {
  links: AssetLinks;
  uses: Pick<AssetsService, "assetUses">;
}

type AssetRecord = Counted & {
  item_open: boolean;
  org_id: string;
  id: string;
  key: string;
  kind: AssetListItem["kind"];
  source: AssetListItem["source"];
  filename: string;
  content_type: string;
  size: number | string;
  status: AssetListItem["status"];
  uploaded_by: string;
  content_id: string | null;
  host: string;
  duration_seconds: number | null;
  failure_reason: string | null;
  processing_percent: number | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type FileLinks = Pick<AssetListItem, "url" | "delivery" | "downloadUrl">;

const NO_LINKS: FileLinks = { url: null, delivery: null, downloadUrl: null };

function writableItem(reach: Exclude<AssetScope["reach"], "all">): SQL | null {
  const writable = reach
    .filter((held) => held.everywhere || held.contentIds.length > 0)
    .map((held) =>
      held.everywhere
        ? sql`ci.type = ${held.type}`
        : sql`(ci.type = ${held.type} and ci.id = any(${textArray(held.contentIds)}))`,
    );
  return writable.length === 0 ? null : sql`(${sql.join(writable, sql` or `)})`;
}

function visibleTo(scope: AssetScope): SQL {
  if (scope.reach === "all") {
    return sql`true`;
  }
  const own = sql`(a.source = 'member' and a.uploaded_by = ${scope.viewerId})`;
  const writable = writableItem(scope.reach);
  if (!writable) {
    return own;
  }
  return sql`(${own} or (a.source = 'library' and exists (
    select 1 from content_items ci
    where ci.org_id = a.org_id and ci.id = a.content_id and ${writable}
  )))`;
}

function itemOpenTo(scope: AssetScope, contentId: string | undefined): SQL {
  if (scope.reach === "all" || contentId === undefined) {
    return sql`true`;
  }
  const writable = writableItem(scope.reach);
  return writable
    ? sql`exists (
        select 1 from content_items ci
        where ci.org_id = ${scope.orgId} and ci.id = ${contentId} and ${writable}
      )`
    : sql`false`;
}

function orderOf(sort: AssetSort | undefined): SQL {
  const direction = sort?.startsWith("-") ? sql`desc` : sql`asc`;
  switch (sort?.replace(/^-/, "")) {
    case "filename":
      return sql`lower(m.filename) ${direction}`;
    case "size":
      return sql`m.size ${direction}`;
    case "createdAt":
      return sql`m.created_at ${direction}`;
    default:
      return sql`m.created_at desc`;
  }
}

export class DrizzleAssetsQueries implements AssetsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: AssetsQueryPorts,
  ) {}

  async listAssets(query: AssetsQuery, scope: AssetScope): Promise<Page<AssetListItem>> {
    const conditions = [sql`a.source = ${query.source ?? "library"}`];
    if (query.kind) {
      conditions.push(sql`a.kind = ${query.kind}`);
    }
    if (query.contentId) {
      conditions.push(sql`a.content_id = ${query.contentId}`);
    }
    if (query.downloadable) {
      conditions.push(sql`a.status = 'ready' and a.source = 'library'
        and (a.kind <> 'video' or a.host = any(${textArray(this.ports.links.downloadableHosts())}))`);
    }
    if (query.delivery) {
      const streamed = sql`(a.kind = 'video' and a.source = 'library' and a.host <> ${STORAGE_HOST})`;
      conditions.push(query.delivery === "hls" ? streamed : sql`not ${streamed}`);
    }
    const search = query.search?.trim();
    if (search) {
      conditions.push(contains(sql`a.filename`, search));
    }
    const page = await this.readAssets(
      scope,
      conditions,
      orderOf(query.sort),
      query,
      itemOpenTo(scope, query.contentId),
    );
    if (!page.itemOpen) {
      throw new NotFoundError("Content", query.contentId ?? "");
    }
    return page.assets;
  }

  async getAsset(id: string, scope: AssetScope): Promise<AssetDetail> {
    const found = await this.readAssets(
      scope,
      [sql`a.id = ${id}`],
      orderOf(undefined),
      { page: 1, pageSize: 1 },
      sql`true`,
    );
    const [asset] = found.assets.rows;
    if (!asset) {
      throw new NotFoundError("Asset", id);
    }
    return asset;
  }

  async listAssetUses(id: string, scope: AssetScope): Promise<AssetUse[]> {
    const found = await this.db.execute<{ id: string }>(sql`
      select a.id from assets a
      where a.org_id = ${scope.orgId} and a.id = ${id} and ${visibleTo(scope)}
    `);
    if (found.rows.length === 0) {
      throw new NotFoundError("Asset", id);
    }
    return this.ports.uses.assetUses(scope.orgId, id);
  }

  private async linksOf(row: AssetRecord): Promise<FileLinks> {
    const { links } = this.ports;
    if (row.status !== "ready") {
      return NO_LINKS;
    }
    if (isLibraryVideo(row)) {
      const file = { id: row.id, host: row.host, key: row.key };
      const signed = await nullWhenRefused(async () => {
        const { url, delivery } = await links.video(file);
        return { url, delivery, downloadUrl: await links.videoDownload(file, row.filename) };
      });
      return signed ?? NO_LINKS;
    }
    return {
      url: await links.sign(row.key),
      delivery: "file",
      downloadUrl: row.source === "library" ? await links.sign(row.key, row.filename) : null,
    };
  }

  private async readAssets(
    scope: AssetScope,
    conditions: SQL[],
    order: SQL,
    request: PageRequest,
    itemOpen: SQL,
  ): Promise<{ assets: Page<AssetListItem>; itemOpen: boolean }> {
    const result = await this.db.execute<AssetRecord>(sql`
      with matched as (
        select a.* from assets a
        where a.org_id = ${scope.orgId}
          and ${sql.join(conditions, sql` and `)}
          and ${visibleTo(scope)}
      ),
      ${pagedSelect({
        from: sql`matched`,
        key: sql`m.*`,
        orderBy: sql`${order}, m.id`,
        request,
        counted: { item_open: itemOpen },
        columns: sql`paged.org_id, paged.id, paged.key, paged.kind, paged.source, paged.filename,
          paged.content_type, paged.size, paged.status, paged.uploaded_by, paged.content_id,
          paged.host, paged.duration_seconds, paged.failure_reason, paged.processing_percent,
          paged.created_at, paged.updated_at`,
      })}
    `);
    const page = toPage(result.rows, request, (row) => row);
    const rows = await Promise.all(
      page.rows.map(async (row) => ({
        orgId: row.org_id,
        id: row.id,
        kind: row.kind,
        source: row.source,
        filename: row.filename,
        contentType: row.content_type,
        size: Number(row.size),
        status: row.status,
        uploadedBy: row.uploaded_by,
        contentId: row.content_id,
        host: row.host,
        durationSeconds: row.duration_seconds,
        failureReason: row.failure_reason,
        processingPercent: row.processing_percent,
        ...(await this.linksOf(row)),
        createdAt: toDate(row.created_at),
        updatedAt: toDate(row.updated_at),
      })),
    );
    return { assets: { ...page, rows }, itemOpen: result.rows[0]?.item_open ?? true };
  }
}

translateDbErrors(DrizzleAssetsQueries);
