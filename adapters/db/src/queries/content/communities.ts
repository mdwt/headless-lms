import { sql, type SQL } from "drizzle-orm";
import { CONTENT_SETTINGS_NAMESPACE } from "@headless-lms/core/content";
import type { CommunityScope } from "@headless-lms/core/shared/queries";
import { digestScheduleSchema, dmSettingsDefaults } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  CommunitiesQuery,
  CommunityDetail,
  CommunityListItem,
  CommunitySort,
  CommunityStatus,
  DmSettings,
  Page,
} from "@headless-lms/core/types";
import { contains } from "../../sql/contains.js";
import { communityMember, personStanding, viewerStanding } from "../access.js";
import type { QueryDb } from "../db.js";
import { toDate } from "../../sql/values.js";
import { pageBounds, toPage, type Counted, type PageRequest } from "../page.js";
import { imageUrl } from "./images.js";
import type { ContentQueryPorts } from "../content.js";

type CommunityRecord = Counted & {
  org_id: string;
  id: string;
  title: string;
  slug: string;
  description: string;
  status: CommunityStatus;
  thumbnail_asset_id: string | null;
  thumbnail_key: string | null;
  dm: DmSettings;
  digest: unknown;
  created_at: Date | string;
  updated_at: Date | string;
  member_count: number;
  space_count: number;
};

interface CommunitiesFilter extends Omit<CommunitiesQuery, "page" | "pageSize"> {
  id?: string;
}

const SORT_COLUMNS = {
  title: sql`lower(m.title)`,
  slug: sql`m.slug`,
  status: sql`m.status`,
  createdAt: sql`m.created_at`,
  updatedAt: sql`m.updated_at`,
};

function isSortColumn(key: string): key is keyof typeof SORT_COLUMNS {
  return key in SORT_COLUMNS;
}

function orderingOf(sort: CommunitySort = "-createdAt"): SQL {
  const key = sort.replace(/^-/, "");
  const direction = sort.startsWith("-") ? sql`desc` : sql`asc`;
  const column = isSortColumn(key) ? SORT_COLUMNS[key] : SORT_COLUMNS.createdAt;
  return sql`${column} ${direction}, m.id ${direction}`;
}

function conditionsOf(filter: CommunitiesFilter): SQL[] {
  const conditions: SQL[] = [sql`s.member`];
  const search = filter.search?.trim();
  if (filter.id !== undefined) {
    conditions.push(sql`s.id = ${filter.id}`);
  }
  if (search) {
    conditions.push(
      sql`(${contains(sql`s.title`, search)} or ${contains(sql`s.description`, search)})`,
    );
  }
  if (filter.status) {
    conditions.push(sql`s.status = ${filter.status}`);
  }
  if (filter.permitted !== undefined) {
    conditions.push(filter.permitted ? sql`s.reads` : sql`not s.reads`);
  }
  return conditions;
}

async function readCommunities(
  db: QueryDb,
  ports: ContentQueryPorts,
  scope: CommunityScope,
  filter: CommunitiesFilter,
  request: PageRequest,
): Promise<Page<CommunityListItem>> {
  const orgId = scope.orgId;
  const org = sql`${orgId}`;
  const standing = viewerStanding(scope);
  const result = await db.execute<CommunityRecord>(sql`
    with seen as (
      select c.org_id, c.id, c.title, c.slug, c.description, c.status, c.thumbnail_asset_id,
        c.created_at, c.updated_at,
        ${JSON.stringify(dmSettingsDefaults)}::jsonb
          || case when jsonb_typeof(st.value -> 'dm') = 'object'
            then st.value -> 'dm' else '{}'::jsonb end as dm,
        st.value -> 'digest' as digest,
        ${communityMember(standing, sql`c.id`)} as member,
        ${standing.at(sql`c.id`).reads} as reads
      from communities c
      left join settings st
        on st.org_id = c.org_id and st.namespace = ${CONTENT_SETTINGS_NAMESPACE} and st.scope_id = c.id
      where c.org_id = ${orgId}
    ),
    matched as (
      select s.* from seen s
      where ${sql.join(conditionsOf(filter), sql` and `)}
    ),
    paged as (
      select m.id, (row_number() over (order by ${orderingOf(filter.sort)}))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(request)}
    )
    select counted.total, paged.ordinal as position,
      m.org_id, m.id, m.title, m.slug, m.description, m.status, m.thumbnail_asset_id,
      thumb.key as thumbnail_key,
      m.dm, m.digest, m.created_at, m.updated_at,
      coalesce(members.total, 0) as member_count,
      coalesce(held.total, 0) as space_count
    from (select count(*)::int as total from matched) counted
    left join paged on true
    left join matched m on m.id = paged.id
    left join assets thumb
      on thumb.org_id = m.org_id and thumb.id = m.thumbnail_asset_id and thumb.status = 'ready'
    left join lateral (
      select count(*)::int as total
      from org_users ou
      where ou.org_id = m.org_id
        and ${communityMember(personStanding(ports.roles.defaults, org, sql`ou.id`), sql`m.id`)}
    ) members on true
    left join lateral (
      select count(*)::int as total
      from spaces sp
      where sp.org_id = m.org_id and sp.community_id = m.id
    ) held on true
    order by paged.ordinal
  `);
  const page = toPage(result.rows, request, (row) => row);
  return {
    ...page,
    rows: await Promise.all(page.rows.map((row) => toListItem(ports, row))),
  };
}

async function toListItem(
  ports: ContentQueryPorts,
  row: CommunityRecord,
): Promise<CommunityListItem> {
  const digest = digestScheduleSchema.safeParse(row.digest);
  const thumbnailUrl = await imageUrl(ports, {
    orgId: row.org_id,
    ownerId: row.id,
    assetId: row.thumbnail_asset_id,
    key: row.thumbnail_key,
    shownPublicly: row.status === "published",
  });
  return {
    orgId: row.org_id,
    id: row.id,
    type: "community",
    title: row.title,
    slug: row.slug,
    description: row.description,
    status: row.status,
    thumbnailAssetId: row.thumbnail_asset_id,
    thumbnailUrl,
    settings: { dm: row.dm, digest: digest.success ? digest.data : null },
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
    memberCount: row.member_count,
    spaceCount: row.space_count,
  };
}

export function listCommunities(
  db: QueryDb,
  ports: ContentQueryPorts,
  query: CommunitiesQuery,
  scope: CommunityScope,
): Promise<Page<CommunityListItem>> {
  const { page, pageSize, ...filter } = query;
  return readCommunities(db, ports, scope, filter, { page, pageSize });
}

export async function getCommunity(
  db: QueryDb,
  ports: ContentQueryPorts,
  communityId: string,
  scope: CommunityScope,
): Promise<CommunityDetail> {
  const found = await readCommunities(
    db,
    ports,
    scope,
    { id: communityId },
    { page: 1, pageSize: 1 },
  );
  const [community] = found.rows;
  if (!community) {
    throw new NotFoundError("Community", communityId);
  }
  return community;
}
