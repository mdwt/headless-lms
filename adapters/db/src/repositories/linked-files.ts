import { and, asc, count, desc, eq, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { parseSort } from "@headless-lms/core/schemas";
import type {
  DownloadAsset,
  EventAsset,
  LinkedFileSort,
  LinkedFilesQuery,
  Page,
} from "@headless-lms/core/types";
import type { ReadyFile } from "@headless-lms/core/assets";
import { assets } from "../schema/assets.js";
import { downloadAssets, eventAssets, downloads } from "../schema/content.js";
import { contains } from "./contains.js";

interface LinkColumns {
  id: AnyColumn;
  seq: AnyColumn;
  displayName: AnyColumn;
  createdAt: AnyColumn;
}

function fileSearch(link: LinkColumns, search: string | undefined): SQL | undefined {
  const term = search?.trim();
  return term ? or(contains(link.displayName, term), contains(assets.filename, term)) : undefined;
}

function fileOrder(link: LinkColumns, sort: LinkedFileSort | undefined): SQL[] {
  const { field, direction } = parseSort(sort ?? "position");
  const order = direction === "desc" ? desc : asc;
  const column =
    field === "name"
      ? sql`coalesce(${link.displayName}, ${assets.filename})`
      : field === "size"
        ? assets.size
        : field === "createdAt"
          ? link.createdAt
          : link.seq;
  return [order(column), order(link.id)];
}

const fileColumns = {
  filename: assets.filename,
  contentType: assets.contentType,
  size: assets.size,
};

export async function downloadFilePage(
  db: NodePgDatabase,
  orgId: string,
  downloadId: string,
  query: LinkedFilesQuery,
): Promise<Page<DownloadAsset & ReadyFile> | null> {
  const [download] = await db
    .select({ id: downloads.id })
    .from(downloads)
    .where(and(eq(downloads.orgId, orgId), eq(downloads.id, downloadId)))
    .limit(1);
  if (!download) {
    return null;
  }
  const ready = and(
    eq(assets.orgId, downloadAssets.orgId),
    eq(assets.id, downloadAssets.assetId),
    eq(assets.status, "ready"),
  );
  const where = and(
    eq(downloadAssets.orgId, orgId),
    eq(downloadAssets.downloadId, downloadId),
    fileSearch(downloadAssets, query.search),
  );
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({ link: downloadAssets, ...fileColumns })
      .from(downloadAssets)
      .innerJoin(assets, ready)
      .where(where)
      .orderBy(...fileOrder(downloadAssets, query.sort))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ value: count() }).from(downloadAssets).innerJoin(assets, ready).where(where),
  ]);
  return {
    rows: rows.map(({ link, ...file }) => ({ ...link, ...file })),
    total: totalRow?.value ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function eventFilePage(
  db: NodePgDatabase,
  orgId: string,
  eventId: string,
  query: LinkedFilesQuery,
): Promise<Page<EventAsset & ReadyFile>> {
  const ready = and(
    eq(assets.orgId, eventAssets.orgId),
    eq(assets.id, eventAssets.assetId),
    eq(assets.status, "ready"),
  );
  const where = and(
    eq(eventAssets.orgId, orgId),
    eq(eventAssets.eventId, eventId),
    fileSearch(eventAssets, query.search),
  );
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({ link: eventAssets, ...fileColumns })
      .from(eventAssets)
      .innerJoin(assets, ready)
      .where(where)
      .orderBy(...fileOrder(eventAssets, query.sort))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ value: count() }).from(eventAssets).innerJoin(assets, ready).where(where),
  ]);
  return {
    rows: rows.map(({ link, ...file }) => ({ ...link, ...file })),
    total: totalRow?.value ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}
