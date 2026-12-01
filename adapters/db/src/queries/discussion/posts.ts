import { sql, type SQL } from "drizzle-orm";
import type { FileUrls } from "@headless-lms/core/assets";
import {
  UNNAMED_MEMBER,
  type PostFileUrls,
  type PostsQueries,
  type PostsScope,
} from "@headless-lms/core/discussion";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { BodyParser } from "@headless-lms/core/shared/ports";
import type {
  AssetKind,
  JsonValue,
  MentionView,
  Page,
  PostAsset,
  PostDetail,
  PostListItem,
  PostStatus,
  PostsQuery,
  PostsSort,
  ReactionCounts,
  SubscriptionState,
} from "@headless-lms/core/types";
import { communityMemberWith, opensSpaceWith } from "../access.js";
import type { QueryDb } from "../db.js";
import { personBadge, textArray, toDate, type PersonBadgeRecord } from "../organizations/sql.js";
import { pageBounds, type Counted, type PageRequest } from "../page.js";
import { badgeJson, toAuthor } from "./badge.js";
import { communityExists, standingOf } from "./standing.js";
import { subscriptionIsActive } from "./subscription.js";

export interface PostsQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
  files: PostFileUrls;
  bodies: BodyParser;
}

interface FileRecord {
  id: string;
  key: string;
  kind: AssetKind;
  filename: string;
  contentType: string;
  size: number;
}

interface FlagRecord {
  id: string;
  reason: string;
  createdAt: string;
  reporter: PersonBadgeRecord;
}

type PostRecord = Counted & {
  found: boolean;
  org_id: string;
  id: string;
  community_id: string;
  space_id: string;
  space_name: string;
  org_user_id: string;
  author: PersonBadgeRecord;
  topic_id: string | null;
  title: string;
  body: string;
  extra: JsonValue;
  cover_asset_id: string | null;
  cover_key: string | null;
  status: PostStatus;
  scheduled_at: Date | string | null;
  published_at: Date | string | null;
  removed_by: string | null;
  pinned: boolean;
  comments_closed: boolean | null;
  reactions_enabled: boolean | null;
  files: FileRecord[];
  reactions: ReactionCounts;
  viewer_reaction: string | null;
  comment_count: number;
  subscription_state: SubscriptionState | null;
  muted_until: Date | string | null;
  bookmarked: boolean;
  mentions: MentionView[];
  flags: FlagRecord[] | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type PostsFilter = Omit<PostsQuery, "page" | "pageSize"> &
  ({ communityId: string; id?: undefined } | { id: string; communityId?: undefined });

function openFlagOn(post: SQL): SQL {
  return sql`(
    select 1 from post_flags pf
    where pf.org_id = ${post}.org_id and pf.post_id = ${post}.id and pf.resolved_at is null
  )`;
}

function bookmarkOn(post: SQL, viewerId: SQL): SQL {
  return sql`(
    select 1 from post_bookmarks pb
    where pb.org_id = ${post}.org_id and pb.post_id = ${post}.id and pb.org_user_id = ${viewerId}
  )`;
}

interface Ordering {
  by: SQL;
  column?: SQL;
}

function orderingOf(sort: PostsSort | undefined, viewerId: SQL, moderates: SQL): Ordering {
  const descending = sort?.startsWith("-") ?? false;
  const way = descending ? sql`desc` : sql`asc`;
  switch (sort?.replace(/^-/, "")) {
    case "publishedAt":
      return { by: sql`m.published_at ${way} nulls last, m.id ${way}` };
    case "createdAt":
      return { by: sql`m.created_at ${way}, m.id ${way}` };
    case "bookmarkedAt":
      return {
        by: sql`m.bookmarked_at ${way} nulls last, m.id ${way}`,
        column: sql`(
          select pb.created_at from post_bookmarks pb
          where pb.org_id = p.org_id and pb.post_id = p.id and pb.org_user_id = ${viewerId}
        ) as bookmarked_at`,
      };
    case "flaggedAt":
      return {
        by: sql`m.flagged_at ${way} nulls last, m.id ${way}`,
        column: sql`case when ${moderates} then (
          select min(pf.created_at) from post_flags pf
          where pf.org_id = p.org_id and pf.post_id = p.id and pf.resolved_at is null
        ) end as flagged_at`,
      };
    default:
      return { by: sql`m.pinned desc, m.published_at desc nulls last, m.id desc` };
  }
}

function conditionsOf(filter: PostsFilter, scope: PostsScope, viewerId: SQL): SQL[] {
  const conditions: SQL[] = [];
  if (filter.id !== undefined) {
    conditions.push(sql`p.id = ${filter.id}`);
  }
  if (filter.communityId !== undefined) {
    conditions.push(sql`p.community_id = ${filter.communityId}`);
  }
  if (filter.spaceId !== undefined) {
    conditions.push(sql`p.space_id = ${filter.spaceId}`);
  }
  if (filter.topicId !== undefined) {
    conditions.push(sql`p.topic_id = ${filter.topicId}`);
  }
  if (filter.author !== undefined) {
    conditions.push(
      sql`p.org_user_id = ${filter.author === "me" ? scope.viewerId : filter.author}`,
    );
  }
  if (filter.status !== undefined) {
    conditions.push(sql`p.status = any(${textArray(filter.status)})`);
  }
  if (filter.bookmarked !== undefined) {
    const bookmarked = sql`exists ${bookmarkOn(sql`p`, viewerId)}`;
    conditions.push(filter.bookmarked ? bookmarked : sql`not ${bookmarked}`);
  }
  if (filter.flagged !== undefined) {
    const flagged = sql`exists ${openFlagOn(sql`p`)}`;
    conditions.push(filter.flagged ? flagged : sql`not ${flagged}`);
  }
  return conditions;
}

async function toPost(
  ports: PostsQueryPorts,
  orgId: string,
  row: PostRecord,
): Promise<PostListItem> {
  const fileOf = new Map(row.files.map((file) => [file.id, file]));
  const shown = ports.bodies.parse(row.body).assetIds.flatMap((id) => fileOf.get(id) ?? []);
  const [coverUrl, assets] = await Promise.all([
    row.cover_asset_id === null
      ? null
      : ports.files.cover({
          orgId,
          postId: row.id,
          status: row.status,
          assetId: row.cover_asset_id,
          key: row.cover_key,
        }),
    Promise.all(
      shown.map(async (file): Promise<[string, PostAsset]> => [
        file.id,
        {
          url: await ports.files.attachment(file),
          kind: file.kind,
          filename: file.filename,
          size: file.size,
        },
      ]),
    ),
  ]);
  return {
    orgId: row.org_id,
    id: row.id,
    communityId: row.community_id,
    spaceId: row.space_id,
    space: { id: row.space_id, name: row.space_name },
    orgUserId: row.org_user_id,
    author: toAuthor(orgId, row.author, ports.fileUrls),
    topicId: row.topic_id,
    title: row.title,
    body: row.body,
    extra: row.extra,
    coverAssetId: row.cover_asset_id,
    coverUrl,
    status: row.status,
    scheduledAt: toDate(row.scheduled_at),
    publishedAt: toDate(row.published_at),
    removedBy: row.removed_by,
    pinned: row.pinned,
    commentsClosed: row.comments_closed,
    reactionsEnabled: row.reactions_enabled,
    assets: Object.fromEntries(assets),
    reactions: row.reactions,
    viewerReaction: row.viewer_reaction,
    commentCount: row.comment_count,
    subscription: row.subscription_state
      ? { state: row.subscription_state, mutedUntil: toDate(row.muted_until) }
      : null,
    bookmarked: row.bookmarked,
    mentions: row.mentions,
    flags:
      row.flags?.map((flag) => ({
        id: flag.id,
        reporter: toAuthor(orgId, flag.reporter, ports.fileUrls),
        reason: flag.reason,
        createdAt: toDate(flag.createdAt),
      })) ?? null,
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

async function readPosts(
  db: QueryDb,
  ports: PostsQueryPorts,
  scope: PostsScope,
  filter: PostsFilter,
  request: PageRequest,
): Promise<{ found: boolean; page: Page<PostListItem> }> {
  const defaults = ports.roles.defaults;
  const orgId = sql`${scope.orgId}`;
  const viewerId = sql`${scope.viewerId}`;
  const standing = standingOf(scope);
  const moderates = standing(sql`p.community_id`).moderates;
  const ordering = orderingOf(filter.sort, viewerId, moderates);
  const conditions = conditionsOf(filter, scope, viewerId);
  const within =
    filter.id !== undefined
      ? sql`s.id in (select x.space_id from posts x where x.org_id = ${orgId} and x.id = ${filter.id})`
      : sql`s.community_id = ${filter.communityId}`;
  const found =
    filter.communityId !== undefined
      ? sql`(
          ${communityExists(orgId, sql`${filter.communityId}`)}
          and ${communityMemberWith(standing, orgId, viewerId, sql`${filter.communityId}`)}
        )`
      : sql`true`;
  const result = await db.execute<PostRecord>(sql`
    with open_space as materialized (
      select s.id
      from spaces s
      where s.org_id = ${orgId}
        and ${within}
        and ${opensSpaceWith(standing, orgId, viewerId, sql`s.id`)}
    ),
    matched as (
      select p.id, p.pinned, p.published_at, p.created_at
        ${ordering.column ? sql`, ${ordering.column}` : sql``}
      from posts p
      join open_space on open_space.id = p.space_id
      where p.org_id = ${orgId}
        and (
          p.org_user_id = ${viewerId}
          or p.status = any(${textArray(scope.readerStatuses)})
          or (${moderates} and p.status = any(${textArray(scope.moderatorStatuses)}))
        )
        ${sql.join(
          conditions.map((condition) => sql`and ${condition}`),
          sql` `,
        )}
    ),
    paged as (
      select m.id, (row_number() over (order by ${ordering.by}))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(request)}
    )
    select counted.total, paged.ordinal as position, ${found} as found,
      p.org_id, p.id, p.community_id, p.space_id, s.name as space_name, p.org_user_id,
      ${badgeJson(defaults, orgId, sql`p.org_user_id`, sql`p.community_id`)} as author,
      p.topic_id, p.title, p.body, p.extra, p.cover_asset_id, cover.key as cover_key,
      p.status, p.scheduled_at, p.published_at, p.removed_by, p.pinned,
      p.comments_closed, p.reactions_enabled,
      coalesce((
        select json_agg(json_build_object(
          'id', a.id, 'key', a.key, 'kind', a.kind, 'filename', a.filename,
          'contentType', a.content_type, 'size', a.size))
        from assets a
        where a.org_id = p.org_id
          and a.id = any(regexp_split_to_array(p.body, '[^A-Za-z0-9_]+'))
          and a.source = 'member'
          and a.status = 'ready'
      ), '[]'::json) as files,
      coalesce((
        select json_object_agg(r.emoji, r.total)
        from (
          select pr.emoji, count(*)::int as total
          from post_reactions pr
          where pr.org_id = p.org_id and pr.post_id = p.id
          group by pr.emoji
        ) r
      ), '{}'::json) as reactions,
      (
        select pr.emoji from post_reactions pr
        where pr.org_id = p.org_id and pr.post_id = p.id and pr.org_user_id = ${viewerId}
      ) as viewer_reaction,
      (
        select count(*)::int from comments c
        where c.org_id = p.org_id and c.post_id = p.id and c.status = 'published'
      ) as comment_count,
      sub.state as subscription_state, sub.muted_until,
      exists ${bookmarkOn(sql`p`, viewerId)} as bookmarked,
      coalesce((
        select json_agg(json_build_object(
            'orgUserId', mn.org_user_id,
            'name', coalesce(mentioned.display_name, ${UNNAMED_MEMBER}::text))
          order by mn.created_at, mn.org_user_id)
        from mentions mn
        join lateral ${personBadge(defaults, orgId, sql`mn.org_user_id`, sql`null`)} mentioned on true
        where mn.org_id = p.org_id and mn.item_type = 'post' and mn.item_id = p.id
      ), '[]'::json) as mentions,
      case when ${moderates} then coalesce((
        select json_agg(json_build_object(
            'id', pf.id, 'reason', pf.reason, 'createdAt', pf.created_at,
            'reporter', ${badgeJson(defaults, orgId, sql`pf.org_user_id`, sql`p.community_id`)})
          order by pf.created_at, pf.id)
        from post_flags pf
        where pf.org_id = p.org_id and pf.post_id = p.id and pf.resolved_at is null
      ), '[]'::json) end as flags,
      p.created_at, p.updated_at
    from (select count(*)::int as total from matched) counted
    left join paged on true
    left join posts p on p.org_id = ${orgId} and p.id = paged.id
    left join spaces s on s.org_id = p.org_id and s.id = p.space_id
    left join assets cover
      on cover.org_id = p.org_id and cover.id = p.cover_asset_id and cover.status = 'ready'
    left join subscriptions sub
      on sub.org_id = p.org_id
      and sub.org_user_id = ${viewerId}
      and sub.item_type = 'post'
      and sub.item_id = p.id
      and ${subscriptionIsActive(sql`sub`)}
    order by paged.ordinal
  `);
  const [first] = result.rows;
  const rows = first && first.position !== null ? result.rows : [];
  return {
    found: first?.found ?? false,
    page: {
      rows: await Promise.all(rows.map((row) => toPost(ports, scope.orgId, row))),
      total: first?.total ?? 0,
      page: request.page,
      pageSize: request.pageSize,
    },
  };
}

export class DrizzlePostsQueries implements PostsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: PostsQueryPorts,
  ) {}

  async listPosts(
    communityId: string,
    query: PostsQuery,
    scope: PostsScope,
  ): Promise<Page<PostListItem>> {
    const { page, pageSize, ...filter } = query;
    const read = await readPosts(
      this.db,
      this.ports,
      scope,
      { ...filter, communityId },
      { page, pageSize },
    );
    if (!read.found) {
      throw new NotFoundError("Community", communityId);
    }
    return read.page;
  }

  async getPost(postId: string, scope: PostsScope): Promise<PostDetail> {
    const read = await readPosts(
      this.db,
      this.ports,
      scope,
      { id: postId },
      { page: 1, pageSize: 1 },
    );
    const [post] = read.page.rows;
    if (!post) {
      throw new NotFoundError("Post", postId);
    }
    return post;
  }
}
