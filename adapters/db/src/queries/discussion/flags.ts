import { sql, type SQL } from "drizzle-orm";
import type { AssetLinks, FileUrls } from "@headless-lms/core/assets";
import {
  UNNAMED,
  type CommunityScope,
  type FlagsPage,
  type FlagsQueries,
} from "@headless-lms/core/discussion";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  ChatKind,
  CommentStatus,
  FlagCounts,
  FlagItemType,
  FlaggedItem,
  FlagsQuery,
  MentionView,
  PostStatus,
} from "@headless-lms/core/types";
import { communityMemberWith } from "../access.js";
import type { QueryDb } from "../db.js";
import { personBadge, toDate, type PersonBadgeRecord } from "../organizations/sql.js";
import { pageBounds, type Counted } from "../page.js";
import { badgeJson, toAuthor, toFlagView, type FlagRecord } from "./badge.js";
import { postVisibleWith } from "./post-visible.js";
import { standingOf } from "../reach.js";
import { communityExists } from "./standing.js";

export interface FlagsQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
  links: AssetLinks;
}

interface AttachmentRecord {
  assetId: string;
  key: string;
}

type FlaggedRecord = Counted & {
  found: boolean;
  counts: Partial<Record<FlagItemType, number>>;
  flags: FlagRecord[];
  flagged_at: Date | string;
  mentions: MentionView[];
  item_id: string;
  body: string;
  item_created_at: Date | string;
  author: PersonBadgeRecord | null;
} & (
    | {
        type: "post";
        title: string;
        status: PostStatus;
        space_id: string;
        space_name: string;
      }
    | {
        type: "comment";
        post_id: string;
        title: string;
        status: CommentStatus;
        space_id: string;
        space_name: string;
      }
    | {
        type: "message";
        deleted_at: Date | string | null;
        attachments: AttachmentRecord[];
        chat_id: string;
        chat_kind: ChatKind;
        chat_locked_at: Date | string | null;
        participant_count: number;
      }
  );

async function toFlaggedItem(
  ports: FlagsQueryPorts,
  orgId: string,
  row: FlaggedRecord,
): Promise<FlaggedItem> {
  const flag = {
    flags: row.flags.map((one) => toFlagView(orgId, one, ports.fileUrls)),
    flaggedAt: toDate(row.flagged_at),
  };
  const item = {
    id: row.item_id,
    body: row.body,
    author: row.author ? toAuthor(orgId, row.author, ports.fileUrls) : null,
    mentions: row.mentions,
    createdAt: toDate(row.item_created_at),
  };
  switch (row.type) {
    case "post":
      return {
        ...flag,
        type: row.type,
        item: { ...item, title: row.title, status: row.status },
        space: { id: row.space_id, name: row.space_name },
      };
    case "comment":
      return {
        ...flag,
        type: row.type,
        item: { ...item, postId: row.post_id, postTitle: row.title, status: row.status },
        space: { id: row.space_id, name: row.space_name },
      };
    case "message":
      return {
        ...flag,
        type: row.type,
        item: {
          ...item,
          deletedAt: toDate(row.deleted_at),
          attachments: await Promise.all(
            row.attachments.map(async ({ assetId, key }) => ({
              assetId,
              url: await ports.links.sign(key),
            })),
          ),
        },
        chat: {
          id: row.chat_id,
          kind: row.chat_kind,
          lockedAt: toDate(row.chat_locked_at),
          participantCount: row.participant_count,
        },
      };
  }
}

function toCounts(counts: Partial<Record<FlagItemType, number>> | undefined): FlagCounts {
  return { post: counts?.post ?? 0, comment: counts?.comment ?? 0, message: counts?.message ?? 0 };
}

export class DrizzleFlagsQueries implements FlagsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: FlagsQueryPorts,
  ) {}

  async listFlags(
    communityId: string,
    query: FlagsQuery,
    scope: CommunityScope,
  ): Promise<FlagsPage> {
    const defaults = this.ports.roles.defaults;
    const orgId = sql`${scope.orgId}`;
    const community = sql`${communityId}`;
    const badgeOf = (orgUserId: SQL) => badgeJson(defaults, orgId, orgUserId, community);
    const standing = standingOf(scope.communities, scope);
    const visible = (post: SQL) => postVisibleWith(standing, orgId, sql`${scope.viewerId}`, post);
    const narrowed: SQL[] = [];
    if (query.type !== undefined) {
      narrowed.push(sql`i.type = ${query.type}`);
    }
    if (query.itemId !== undefined) {
      narrowed.push(sql`i.item_id = ${query.itemId}`);
    }
    const result = await this.db.execute<FlaggedRecord>(sql`
      with flag as (
        select 'post'::text as type, pf.id, pf.org_user_id as reporter_id, pf.reason,
          pf.created_at, pf.post_id as item_id, fp.space_id
        from post_flags pf
        join posts fp on fp.org_id = pf.org_id and fp.id = pf.post_id
        where pf.org_id = ${orgId} and fp.community_id = ${community} and pf.resolved_at is null
          and ${visible(sql`fp`)}
        union all
        select 'comment'::text, cf.id, cf.org_user_id, cf.reason,
          cf.created_at, cf.comment_id, cp.space_id
        from comment_flags cf
        join comments fc on fc.org_id = cf.org_id and fc.id = cf.comment_id
        join posts cp on cp.org_id = fc.org_id and cp.id = fc.post_id
        where cf.org_id = ${orgId} and cp.community_id = ${community} and cf.resolved_at is null
          and ${visible(sql`cp`)}
        union all
        select 'message'::text, mf.id, mf.org_user_id, mf.reason,
          mf.created_at, mf.message_id, null::text
        from message_flags mf
        where mf.org_id = ${orgId} and mf.community_id = ${community} and mf.resolved_at is null
      ),
      item as (
        select f.type, f.item_id, f.space_id, min(f.created_at) as flagged_at
        from flag f
        group by f.type, f.item_id, f.space_id
      ),
      scoped as (
        select i.* from item i
        ${query.spaceId === undefined ? sql`` : sql`where i.space_id = ${query.spaceId}`}
      ),
      matched as (
        select i.* from scoped i
        ${narrowed.length > 0 ? sql`where ${sql.join(narrowed, sql` and `)}` : sql``}
      ),
      paged as (
        select m.*,
          (row_number() over (order by m.flagged_at, m.type, m.item_id))::int as ordinal
        from matched m
        order by ordinal
        ${pageBounds(query)}
      )
      select counted.total, counted.counts, paged.ordinal as position,
        (
          ${communityExists(orgId, community)}
          and ${communityMemberWith(standing, orgId, sql`${scope.viewerId}`, community)}
        ) as found,
        paged.type, paged.item_id, paged.flagged_at,
        (
          select json_agg(json_build_object(
              'id', f.id, 'reason', f.reason, 'createdAt', f.created_at,
              'reporter', ${badgeOf(sql`f.reporter_id`)})
            order by f.created_at, f.id)
          from flag f
          where f.type = paged.type and f.item_id = paged.item_id
        ) as flags,
        coalesce((
          select json_agg(json_build_object(
              'orgUserId', mn.org_user_id,
              'name', coalesce(named.display_name, ${UNNAMED}::text))
            order by mn.created_at, mn.org_user_id)
          from mentions mn
          join lateral ${personBadge(defaults, orgId, sql`mn.org_user_id`, sql`null`)} named on true
          where mn.org_id = ${orgId} and mn.item_type = paged.type and mn.item_id = paged.item_id
        ), '[]'::json) as mentions,
        coalesce(post.body, comment.body, message.body) as body,
        coalesce(post.created_at, comment.created_at, message.created_at) as item_created_at,
        ${badgeOf(sql`coalesce(post.org_user_id, comment.org_user_id, message.org_user_id)`)} as author,
        coalesce(post.title, commented.title) as title,
        coalesce(post.status, comment.status) as status,
        comment.post_id,
        s.id as space_id, s.name as space_name,
        message.deleted_at,
        coalesce((
          select json_agg(json_build_object('assetId', ma.asset_id, 'key', a.key)
            order by ma.seq, ma.asset_id)
          from message_attachments ma
          join assets a on a.org_id = ma.org_id and a.id = ma.asset_id and a.status = 'ready'
          where ma.org_id = message.org_id and ma.message_id = message.id
        ), '[]'::json) as attachments,
        chat.id as chat_id, chat.kind as chat_kind, chat.locked_at as chat_locked_at,
        (
          select count(*)::int from chat_users cu
          where cu.org_id = chat.org_id and cu.chat_id = chat.id and cu.left_at is null
        ) as participant_count
      from (
        select (select count(*)::int from matched) as total,
          coalesce((
            select json_object_agg(t.type, t.items)
            from (select i.type, count(*)::int as items from scoped i group by i.type) t
          ), '{}'::json) as counts
      ) counted
      left join paged on true
      left join posts post
        on paged.type = 'post' and post.org_id = ${orgId} and post.id = paged.item_id
      left join comments comment
        on paged.type = 'comment' and comment.org_id = ${orgId} and comment.id = paged.item_id
      left join posts commented on commented.org_id = comment.org_id and commented.id = comment.post_id
      left join messages message
        on paged.type = 'message' and message.org_id = ${orgId} and message.id = paged.item_id
      left join chats chat on chat.org_id = message.org_id and chat.id = message.chat_id
      left join spaces s on s.org_id = ${orgId} and s.id = paged.space_id
      order by paged.ordinal
    `);
    const [first] = result.rows;
    if (!first?.found) {
      throw new NotFoundError("Community", communityId);
    }
    const rows = first.position !== null ? result.rows : [];
    return {
      rows: await Promise.all(rows.map((row) => toFlaggedItem(this.ports, scope.orgId, row))),
      total: first.total,
      counts: toCounts(first.counts),
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
