import { sql, type SQL } from "drizzle-orm";
import type { FileLinks, FileUrls } from "@headless-lms/core/assets";
import type {
  ChatsPage,
  ChatsQueries,
  ChatsQueryScope,
  PermissionReach,
} from "@headless-lms/core/discussion";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  ChatDetail,
  ChatKind,
  ChatListItem,
  ChatStatus,
  ChatsQuery,
  CommentAuthor,
  MessageDetail,
  MessageListItem,
  MessagesQuery,
  Page,
  ReactionCounts,
  SubscriptionState,
} from "@headless-lms/core/types";
import {
  requestTo,
  subscriptionLapsed,
  unreadMessages,
  unreadToward,
} from "../../repositories/discussion/chats.js";
import { communityMemberWith, type CommunityStandingOf } from "../access.js";
import type { QueryDb } from "../db.js";
import { personBadge, textArray, toDate, type PersonBadgeRecord } from "../organizations/sql.js";
import { pageBounds, toPage, type Counted, type PageRequest } from "../page.js";

export interface ChatsQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
  fileLinks: FileLinks;
}

const UNNAMED = "A member";

function reaches(reach: PermissionReach, contentId: SQL): SQL {
  if (reach.org) {
    return sql`true`;
  }
  if (reach.content.length === 0) {
    return sql`false`;
  }
  return sql`(${contentId} = any(${textArray(reach.content)}))`;
}

function standingOf(scope: ChatsQueryScope): CommunityStandingOf {
  return (communityId) => ({
    reads: reaches(scope.reads, communityId),
    moderates: reaches(scope.moderates, communityId),
  });
}

function toAuthor(
  orgId: string,
  badge: PersonBadgeRecord,
  fileUrls: Pick<FileUrls, "publicImage">,
): CommentAuthor {
  const imageUrl = badge.image_asset_id
    ? fileUrls.publicImage(orgId, badge.id, badge.image_asset_id)
    : null;
  return {
    id: badge.id,
    firstName: badge.first_name,
    lastName: badge.last_name,
    displayName: badge.display_name,
    headline: badge.headline,
    image: imageUrl,
    imageAssetId: badge.image_asset_id,
    imageUrl,
    team: badge.team,
    roleName: badge.role_name,
  };
}

interface LastMessageRecord {
  id: string;
  orgUserId: string;
  body: string;
  createdAt: string;
  deletedAt: string | null;
}

type ChatRecord = Counted & {
  member: boolean;
  unread_total: number;
  requests_total: number;
  id: string;
  community_id: string;
  kind: ChatKind;
  status: ChatStatus;
  created_by: string | null;
  locked_at: Date | string | null;
  locked_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  request: boolean;
  last_read_message_id: string | null;
  unread: number;
  subscription_state: SubscriptionState | null;
  muted_until: Date | string | null;
  last_message: LastMessageRecord | null;
  participants: PersonBadgeRecord[];
};

type ChatTarget = { communityId: string } | { chatId: string };

interface ChatFilter {
  requests?: boolean;
  with?: string;
}

interface ChatsRead {
  page: Page<ChatListItem>;
  member: boolean;
  unread: number;
  requests: number;
}

async function readChats(
  db: QueryDb,
  ports: ChatsQueryPorts,
  target: ChatTarget,
  filter: ChatFilter,
  request: PageRequest,
  scope: ChatsQueryScope,
): Promise<ChatsRead> {
  const { orgId, viewerId } = scope;
  const org = sql`${orgId}`;
  const viewer = sql`${viewerId}`;
  const standing = standingOf(scope);
  const defaults = ports.roles.defaults;
  const community =
    "communityId" in target
      ? sql`co.id = ${target.communityId}`
      : sql`co.id = (
          select held.community_id from chats held
          where held.org_id = ${orgId} and held.id = ${target.chatId}
        )`;
  const conditions: SQL[] = [];
  if (filter.requests !== undefined) {
    conditions.push(filter.requests ? sql`m.request` : sql`not m.request`);
  }
  if (filter.with !== undefined) {
    conditions.push(sql`(
      m.kind = 'direct'
      and ${filter.with} <> ${viewerId}
      and exists (
        select 1 from chat_users other
        where other.org_id = ${orgId}
          and other.chat_id = m.id
          and other.org_user_id = ${filter.with}
      )
    )`);
  }
  const result = await db.execute<ChatRecord>(sql`
    with community as (
      select co.id
      from communities co
      where co.org_id = ${orgId}
        and ${community}
        and ${communityMemberWith(standing, org, viewer, sql`co.id`)}
    ),
    mine as (
      select c.id, c.community_id, c.kind, c.status, c.created_by, c.locked_at, c.locked_by,
        c.created_at, c.updated_at, cu.last_read_message_id,
        ${requestTo(
          { kind: sql`c.kind`, status: sql`c.status`, createdBy: sql`c.created_by` },
          viewer,
        )} as request,
        ${unreadMessages({
          orgId: sql`cu.org_id`,
          chatId: sql`cu.chat_id`,
          orgUserId: sql`cu.org_user_id`,
          lastReadMessageId: sql`cu.last_read_message_id`,
        })} as unread,
        sub.state as subscription_state, sub.muted_until
      from chat_users cu
      join community on community.id = cu.community_id
      join chats c on c.org_id = cu.org_id and c.id = cu.chat_id
      left join subscriptions sub
        on sub.org_id = cu.org_id
        and sub.org_user_id = cu.org_user_id
        and sub.item_type = 'chat'
        and sub.item_id = cu.chat_id
        and not ${subscriptionLapsed(
          { state: sql`sub.state`, mutedUntil: sql`sub.muted_until` },
          sql`now()`,
        )}
      where cu.org_id = ${orgId}
        and cu.org_user_id = ${viewerId}
        and cu.left_at is null
        ${"chatId" in target ? sql`and cu.chat_id = ${target.chatId}` : sql``}
    ),
    matched as (
      select m.* from mine m
      ${conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``}
    ),
    paged as (
      select m.*,
        (row_number() over (order by m.updated_at desc, m.id desc))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(request)}
    )
    select counted.total, counted.member, counted.unread_total, counted.requests_total,
      paged.ordinal as position,
      paged.id, paged.community_id, paged.kind, paged.status, paged.created_by,
      paged.locked_at, paged.locked_by, paged.created_at, paged.updated_at,
      paged.request, paged.last_read_message_id, paged.unread,
      paged.subscription_state, paged.muted_until,
      latest.message as last_message,
      coalesce(people.participants, '[]'::json) as participants
    from (
      select
        (select count(*)::int from matched) as total,
        exists (select 1 from community) as member,
        (
          select coalesce(sum(${unreadToward(
            sql`m.request`,
            sql`coalesce(m.subscription_state = 'muted', false)`,
            sql`m.unread`,
          )}), 0)::int
          from mine m
        ) as unread_total,
        (select count(*)::int from mine m where m.request) as requests_total
    ) counted
    left join paged on true
    left join lateral (
      select json_build_object(
          'id', sent.id,
          'orgUserId', sent.org_user_id,
          'body', case
            when sent.deleted_at is not null and not ${standing(sql`paged.community_id`).moderates}
              then ''
            else sent.body
          end,
          'createdAt', sent.created_at,
          'deletedAt', sent.deleted_at
        ) as message
      from messages sent
      where sent.org_id = ${orgId} and sent.chat_id = paged.id
      order by sent.created_at desc, sent.id desc
      limit 1
    ) latest on true
    left join lateral (
      select json_agg(row_to_json(badge) order by badge.id) as participants
      from chat_users present
      join lateral ${personBadge(
        defaults,
        org,
        sql`present.org_user_id`,
        sql`paged.community_id`,
      )} badge on true
      where present.org_id = ${orgId}
        and present.chat_id = paged.id
        and present.left_at is null
    ) people on true
    order by paged.ordinal
  `);
  const [first] = result.rows;
  return {
    page: toPage(result.rows, request, (row) => ({
      id: row.id,
      communityId: row.community_id,
      kind: row.kind,
      status: row.status,
      createdBy: row.created_by,
      lockedAt: toDate(row.locked_at),
      lockedBy: row.locked_by,
      createdAt: toDate(row.created_at),
      updatedAt: toDate(row.updated_at),
      participants: row.participants.map((badge) => toAuthor(orgId, badge, ports.fileUrls)),
      request: row.request,
      lastReadMessageId: row.last_read_message_id,
      unread: row.unread,
      subscription: row.subscription_state
        ? { state: row.subscription_state, mutedUntil: toDate(row.muted_until) }
        : null,
      lastMessage: row.last_message
        ? {
            id: row.last_message.id,
            orgUserId: row.last_message.orgUserId,
            body: row.last_message.body,
            createdAt: toDate(row.last_message.createdAt),
            deletedAt: toDate(row.last_message.deletedAt),
          }
        : null,
    })),
    member: first?.member ?? false,
    unread: first?.unread_total ?? 0,
    requests: first?.requests_total ?? 0,
  };
}

interface AttachmentRecord {
  assetId: string;
  key: string;
}

interface MentionRecord {
  orgUserId: string;
  name: string;
}

type MessageRecord = Counted & {
  visible: boolean;
  id: string;
  community_id: string;
  chat_id: string;
  org_user_id: string;
  body: string;
  reply_to_id: string | null;
  client_id: string | null;
  edited_at: Date | string | null;
  deleted_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  sender: PersonBadgeRecord;
  attachments: AttachmentRecord[];
  reactions: ReactionCounts;
  viewer_reaction: string | null;
  mentions: MentionRecord[];
};

type MessageTarget = { chatId: string } | { messageId: string };

interface MessagesRead {
  page: Page<MessageListItem>;
  visible: boolean;
}

async function readMessages(
  db: QueryDb,
  ports: ChatsQueryPorts,
  target: MessageTarget,
  request: PageRequest,
  scope: ChatsQueryScope,
): Promise<MessagesRead> {
  const { orgId, viewerId } = scope;
  const org = sql`${orgId}`;
  const viewer = sql`${viewerId}`;
  const standing = standingOf(scope);
  const defaults = ports.roles.defaults;
  const moderates = standing(sql`c.community_id`).moderates;
  const participates = sql`exists (
    select 1 from chat_users cu
    where cu.org_id = c.org_id
      and cu.chat_id = c.id
      and cu.org_user_id = ${viewerId}
      and cu.left_at is null
  )`;
  const chat =
    "chatId" in target
      ? sql`c.id = ${target.chatId} and ${participates}`
      : sql`c.id = (
          select held.chat_id from messages held
          where held.org_id = ${orgId} and held.id = ${target.messageId}
        ) and (${participates} or ${moderates})`;
  const hidden = sql`(paged.deleted_at is not null and not paged.sees_deleted)`;
  const result = await db.execute<MessageRecord>(sql`
    with chat as (
      select c.id, c.community_id, ${moderates} as sees_deleted
      from chats c
      where c.org_id = ${orgId}
        and ${chat}
        and ${communityMemberWith(standing, org, viewer, sql`c.community_id`)}
    ),
    matched as (
      select m.id, m.community_id, m.chat_id, m.org_user_id, m.body, m.reply_to_id,
        m.client_id, m.edited_at, m.deleted_at, m.created_at, m.updated_at,
        chat.sees_deleted
      from messages m
      join chat on chat.id = m.chat_id
      where m.org_id = ${orgId}
        ${"messageId" in target ? sql`and m.id = ${target.messageId}` : sql``}
    ),
    paged as (
      select m.*,
        (row_number() over (order by m.created_at desc, m.id desc))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(request)}
    )
    select counted.total, counted.visible, paged.ordinal as position,
      paged.id, paged.community_id, paged.chat_id, paged.org_user_id,
      case when ${hidden} then '' else paged.body end as body,
      paged.reply_to_id, paged.client_id, paged.edited_at, paged.deleted_at,
      paged.created_at, paged.updated_at,
      sender.badge as sender,
      coalesce(files.attachments, '[]'::json) as attachments,
      coalesce(reacted.reactions, '{}'::json) as reactions,
      own.emoji as viewer_reaction,
      coalesce(named.mentions, '[]'::json) as mentions
    from (
      select
        (select count(*)::int from matched) as total,
        exists (select 1 from chat) as visible
    ) counted
    left join paged on true
    left join lateral (
      select row_to_json(badge) as badge
      from ${personBadge(defaults, org, sql`paged.org_user_id`, sql`paged.community_id`)} badge
    ) sender on true
    left join lateral (
      select json_agg(
          json_build_object('assetId', attached.asset_id, 'key', file.key)
          order by attached.seq, attached.asset_id
        ) as attachments
      from message_attachments attached
      join assets file
        on file.org_id = attached.org_id
        and file.id = attached.asset_id
        and file.status = 'ready'
      where attached.org_id = ${orgId}
        and attached.message_id = paged.id
        and not ${hidden}
    ) files on true
    left join lateral (
      select json_object_agg(tally.emoji, tally.count) as reactions
      from (
        select given.emoji, count(*)::int as count
        from message_reactions given
        where given.org_id = ${orgId} and given.message_id = paged.id
        group by given.emoji
      ) tally
    ) reacted on true
    left join message_reactions own
      on own.org_id = ${orgId}
      and own.message_id = paged.id
      and own.org_user_id = ${viewerId}
    left join lateral (
      select json_agg(
          json_build_object(
            'orgUserId', mention.org_user_id,
            'name', coalesce(person.display_name, ${UNNAMED})
          )
          order by mention.created_at, mention.org_user_id
        ) as mentions
      from mentions mention
      join lateral ${personBadge(defaults, org, sql`mention.org_user_id`, sql`null`)} person on true
      where mention.org_id = ${orgId}
        and mention.item_type = 'message'
        and mention.item_id = paged.id
        and not ${hidden}
    ) named on true
    order by paged.ordinal
  `);
  const keys = [...new Set(result.rows.flatMap((row) => row.attachments.map((file) => file.key)))];
  const links = new Map(
    await Promise.all(keys.map(async (key) => [key, await ports.fileLinks.signed(key)] as const)),
  );
  const [first] = result.rows;
  return {
    page: toPage(result.rows, request, (row) => ({
      id: row.id,
      communityId: row.community_id,
      chatId: row.chat_id,
      orgUserId: row.org_user_id,
      body: row.body,
      replyToId: row.reply_to_id,
      clientId: row.client_id,
      editedAt: toDate(row.edited_at),
      deletedAt: toDate(row.deleted_at),
      createdAt: toDate(row.created_at),
      updatedAt: toDate(row.updated_at),
      sender: toAuthor(orgId, row.sender, ports.fileUrls),
      attachments: row.attachments.flatMap((file) => {
        const url = links.get(file.key);
        return url === undefined ? [] : [{ assetId: file.assetId, url }];
      }),
      reactions: row.reactions,
      viewerReaction: row.viewer_reaction,
      mentions: row.mentions,
    })),
    visible: first?.visible ?? false,
  };
}

export class DrizzleChatsQueries implements ChatsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: ChatsQueryPorts,
  ) {}

  async listChats(
    communityId: string,
    query: ChatsQuery,
    scope: ChatsQueryScope,
  ): Promise<ChatsPage> {
    const { page, pageSize, ...filter } = query;
    const read = await readChats(
      this.db,
      this.ports,
      { communityId },
      filter,
      { page, pageSize },
      scope,
    );
    if (!read.member) {
      throw new NotFoundError("Community", communityId);
    }
    return { ...read.page, unread: read.unread, requests: read.requests };
  }

  async getChat(chatId: string, scope: ChatsQueryScope): Promise<ChatDetail> {
    const read = await readChats(
      this.db,
      this.ports,
      { chatId },
      {},
      { page: 1, pageSize: 1 },
      scope,
    );
    const [chat] = read.page.rows;
    if (!chat) {
      throw new NotFoundError("Chat", chatId);
    }
    return chat;
  }

  async listMessages(
    chatId: string,
    query: MessagesQuery,
    scope: ChatsQueryScope,
  ): Promise<Page<MessageListItem>> {
    const read = await readMessages(this.db, this.ports, { chatId }, query, scope);
    if (!read.visible) {
      throw new NotFoundError("Chat", chatId);
    }
    return read.page;
  }

  async getMessage(messageId: string, scope: ChatsQueryScope): Promise<MessageDetail> {
    const read = await readMessages(
      this.db,
      this.ports,
      { messageId },
      { page: 1, pageSize: 1 },
      scope,
    );
    const [message] = read.page.rows;
    if (!message) {
      throw new NotFoundError("Message", messageId);
    }
    return message;
  }
}
