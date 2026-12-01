import { sql, type SQL } from "drizzle-orm";
import type { DownloadDetailScope, ItemReadScope } from "@headless-lms/core/content";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  DownloadDetail,
  DownloadFile,
  DownloadListItem,
  DownloadStatus,
  ListDownloadsQuery,
  Page,
} from "@headless-lms/core/types";
import { contains } from "../../repositories/contains.js";
import { openItems } from "../access.js";
import type { QueryDb } from "../db.js";
import { toDate } from "../organizations/sql.js";
import { pageBounds, toPage, type Counted, type PageRequest } from "../page.js";
import { opensByGrant, seesItem, sortOf, thumbnailUrl, type ContentQueryPorts } from "./catalog.js";

type ListedFile = Omit<DownloadFile, "url"> & { key: string };

type DownloadRecord = Counted & {
  org_id: string;
  id: string;
  title: string;
  slug: string;
  description: string;
  status: DownloadStatus;
  category: string;
  thumbnail_asset_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  thumbnail_key: string | null;
  file_count: number;
  total_size: number;
};

type DownloadDetailRecord = DownloadRecord & {
  files: ListedFile[];
  access_count: number | null;
};

const SORTS: Record<string, SQL> = {
  title: sql`lower(m.title)`,
  slug: sql`m.slug`,
  status: sql`m.status`,
  category: sql`lower(m.category)`,
  createdAt: sql`m.created_at`,
  updatedAt: sql`m.updated_at`,
};

interface DownloadFilter extends Omit<ListDownloadsQuery, "page" | "pageSize"> {
  id?: string;
}

function conditionsOf(scope: ItemReadScope, filter: DownloadFilter): SQL[] {
  const download = sql`d`;
  const conditions: SQL[] = [sql`d.org_id = ${scope.orgId}`, seesItem(scope, download)];
  const search = filter.search?.trim();
  if (filter.id !== undefined) {
    conditions.push(sql`d.id = ${filter.id}`);
  }
  if (filter.status) {
    conditions.push(sql`d.status = ${filter.status}`);
  }
  if (filter.category) {
    conditions.push(sql`d.category = ${filter.category}`);
  }
  if (search) {
    conditions.push(
      sql`(${contains(sql`d.title`, search)} or ${contains(sql`d.category`, search)})`,
    );
  }
  if (filter.granted !== undefined) {
    const granted = opensByGrant(scope, download);
    conditions.push(filter.granted ? granted : sql`not ${granted}`);
  }
  return conditions;
}

function downloadsSql(
  scope: ItemReadScope,
  filter: DownloadFilter,
  request: PageRequest,
  detail?: { columns: SQL; joins: SQL },
): SQL {
  const { key, way } = sortOf(filter.sort, "-createdAt");
  return sql`
    with matched as (
      select d.*
      from downloads d
      where ${sql.join(conditionsOf(scope, filter), sql` and `)}
    ),
    paged as (
      select m.id,
        (row_number() over (order by ${SORTS[key] ?? sql`m.created_at`} ${way}, m.id))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(request)}
    )
    select counted.total, paged.ordinal as position,
      d.org_id, d.id, d.title, d.slug, d.description, d.status, d.category,
      d.thumbnail_asset_id, d.created_at, d.updated_at,
      cover.key as thumbnail_key,
      held.file_count, held.total_size
      ${detail ? sql`, ${detail.columns}` : sql``}
    from (select count(*)::int as total from matched) counted
    left join paged on true
    left join matched d on d.id = paged.id
    left join assets cover
      on cover.org_id = d.org_id and cover.id = d.thumbnail_asset_id and cover.status = 'ready'
    left join lateral (
      select count(*)::int as file_count, coalesce(sum(f.size), 0)::float8 as total_size
      from download_assets da
      join assets f on f.org_id = da.org_id and f.id = da.asset_id and f.status = 'ready'
      where da.org_id = d.org_id and da.download_id = d.id
    ) held on true
    ${detail ? detail.joins : sql``}
    order by paged.ordinal
  `;
}

async function toDownload(
  ports: ContentQueryPorts,
  row: DownloadRecord,
): Promise<DownloadListItem> {
  return {
    orgId: row.org_id,
    id: row.id,
    type: "download",
    title: row.title,
    slug: row.slug,
    description: row.description,
    status: row.status,
    category: row.category,
    thumbnailAssetId: row.thumbnail_asset_id,
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
    thumbnailUrl: await thumbnailUrl(ports, {
      orgId: row.org_id,
      id: row.id,
      published: row.status === "published",
      assetId: row.thumbnail_asset_id,
      key: row.thumbnail_key,
    }),
    fileCount: row.file_count,
    totalSize: row.total_size,
  };
}

export async function listDownloads(
  db: QueryDb,
  ports: ContentQueryPorts,
  query: ListDownloadsQuery,
  scope: ItemReadScope,
): Promise<Page<DownloadListItem>> {
  const { page, pageSize, ...filter } = query;
  const request = { page, pageSize };
  const result = await db.execute<DownloadRecord>(downloadsSql(scope, filter, request));
  const found = toPage(result.rows, request, (row) => row);
  return { ...found, rows: await Promise.all(found.rows.map((row) => toDownload(ports, row))) };
}

export async function getDownload(
  db: QueryDb,
  ports: ContentQueryPorts,
  downloadId: string,
  scope: DownloadDetailScope,
): Promise<DownloadDetail> {
  const request = { page: 1, pageSize: 1 };
  const result = await db.execute<DownloadDetailRecord>(
    downloadsSql(scope, { id: downloadId }, request, {
      columns: sql`coalesce(listed.files, '[]'::json) as files,
        ${
          scope.countsAccess
            ? sql`(
                select count(distinct holder.org_user_id)::int
                from ${openItems(sql`${scope.orgId}`)} holder
                where holder.content_id = d.id
              )`
            : sql`null::int`
        } as access_count`,
      joins: sql`left join lateral (
        select json_agg(json_build_object(
            'assetId', f.id,
            'seq', da.seq,
            'displayName', da.display_name,
            'filename', f.filename,
            'contentType', f.content_type,
            'size', f.size,
            'key', f.key)
          order by da.seq, da.id) as files
        from download_assets da
        join assets f on f.org_id = da.org_id and f.id = da.asset_id and f.status = 'ready'
        where da.org_id = d.org_id and da.download_id = d.id
      ) listed on true`,
    }),
  );
  const [row] = toPage(result.rows, request, (found) => found).rows;
  if (!row) {
    throw new NotFoundError("Download", downloadId);
  }
  return {
    ...(await toDownload(ports, row)),
    files: await Promise.all(
      row.files.map(async ({ key, ...file }) => ({
        ...file,
        url: await ports.signedUrls.signed({ key, saveAs: file.displayName ?? file.filename }),
      })),
    ),
    accessCount: row.access_count,
  };
}
