import { sql, type SQL } from "drizzle-orm";
import type { AssetLinks, FileUrls } from "@headless-lms/core/assets";
import type { ChatsQueries } from "@headless-lms/core/discussion";
import type { CommunityScope } from "@headless-lms/core/shared/queries";
import { UNNAMED } from "@headless-lms/core/discussion";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  BlockListItem,
  BlocksQuery,
  ChatDetail,
  ChatKind,
  ChatListItem,
  ChatsPage,
  ChatsQuery,
  ChatStates,
  ChatStatus,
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
} from "../../sql/discussion.js";
import { communityMember, viewerStanding } from "../access.js";
import type { QueryDb } from "../db.js";
import { personBadge, type PersonBadgeRecord } from "../organizations/sql.js";
import { toDate } from "../../sql/values.js";
import { pagedSelect, toPage, type Counted, type PageRequest } from "../page.js";
import { badgeJson, toAuthor } from "./badge.js";
import { translateDbErrors } from "../../repositories/pg-errors.js";

export interface ChatsQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
  links: AssetLinks;
}

interface LastMessageRecord {
  id: string;
  orgUserId: string | null;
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
  scope: CommunityScope,
): Promise<ChatsRead> {
  const { orgId, viewerId } = scope;
  const org = sql`${orgId}`;
  const viewer = sql`${viewerId}`;
  const standing = viewerStanding(scope);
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
        and ${communityMember(standing, sql`co.id`)}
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
    ${pagedSelect({
      from: sql`matched`,
      key: sql`m.*`,
      orderBy: sql`m.updated_at desc, m.id desc`,
      request,
      counted: {
        member: sql`exists (select 1 from community)`,
        unread_total: sql`(
          select coalesce(sum(${unreadToward(
            sql`m.request`,
            sql`coalesce(m.subscription_state = 'muted', false)`,
            sql`m.unread`,
          )}), 0)::int
          from mine m
        )`,
        requests_total: sql`(select count(*)::int from mine m where m.request)`,
      },
      columns: sql`paged.id, paged.community_id, paged.kind, paged.status, paged.created_by,
        paged.locked_at, paged.locked_by, paged.created_at, paged.updated_at,
        paged.request, paged.last_read_message_id, paged.unread,
        paged.subscription_state, paged.muted_until,
        latest.message as last_message,
        coalesce(people.participants, '[]'::json) as participants`,
      joins: sql`left join lateral (
          select json_build_object(
              'id', sent.id,
              'orgUserId', sent.org_user_id,
              'body', case when sent.deleted_at is not null then '' else sent.body end,
              'createdAt', sent.created_at,
              'deletedAt', sent.deleted_at
            ) as message
          from messages sent
          where sent.org_id = ${orgId} and sent.chat_id = paged.id
          order by sent.created_at desc, sent.id desc
          limit 1
        ) latest on true
        left join lateral (
          select json_agg(row_to_json(badge) order by badge.id collate "C") as participants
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
        ) people on true`,
    })}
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
  org_user_id: string | null;
  body: string;
  reply_to_id: string | null;
  client_id: string | null;
  edited_at: Date | string | null;
  deleted_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  sender: PersonBadgeRecord | null;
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
  scope: CommunityScope,
): Promise<MessagesRead> {
  const { orgId, viewerId } = scope;
  const org = sql`${orgId}`;
  const standing = viewerStanding(scope);
  const defaults = ports.roles.defaults;
  const moderates = standing.at(sql`c.community_id`).moderates;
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
  const hidden = sql`(paged.deleted_at is not null)`;
  const result = await db.execute<MessageRecord>(sql`
    with chat as (
      select c.id, c.community_id
      from chats c
      where c.org_id = ${orgId}
        and ${chat}
        and ${communityMember(standing, sql`c.community_id`)}
    ),
    matched as (
      select m.id, m.community_id, m.chat_id, m.org_user_id, m.body, m.reply_to_id,
        m.client_id, m.edited_at, m.deleted_at, m.created_at, m.updated_at
      from messages m
      join chat on chat.id = m.chat_id
      where m.org_id = ${orgId}
        ${"messageId" in target ? sql`and m.id = ${target.messageId}` : sql``}
    ),
    ${pagedSelect({
      from: sql`matched`,
      key: sql`m.*`,
      orderBy: sql`m.created_at desc, m.id desc`,
      request,
      counted: { visible: sql`exists (select 1 from chat)` },
      columns: sql`paged.id, paged.community_id, paged.chat_id, paged.org_user_id,
        case when ${hidden} then '' else paged.body end as body,
        paged.reply_to_id, paged.client_id, paged.edited_at, paged.deleted_at,
        paged.created_at, paged.updated_at,
        sender.badge as sender,
        coalesce(files.attachments, '[]'::json) as attachments,
        coalesce(reacted.reactions, '{}'::json) as reactions,
        own.emoji as viewer_reaction,
        coalesce(named.mentions, '[]'::json) as mentions`,
      joins: sql`left join lateral (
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
        ) named on true`,
    })}
  `);
  const keys = [...new Set(result.rows.flatMap((row) => row.attachments.map((file) => file.key)))];
  const links = new Map(
    await Promise.all(keys.map(async (key) => [key, await ports.links.sign(key)] as const)),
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
      sender: row.sender ? toAuthor(orgId, row.sender, ports.fileUrls) : null,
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

type ChatStateRecord = {
  chat_id: string;
  last_read_message_id: string | null;
  subscription_state: SubscriptionState | null;
  muted_until: Date | string | null;
  lapsed: boolean;
  unread: number;
  unread_total: number | null;
  requests: number | null;
};

async function readChatStates(
  db: QueryDb,
  communityId: string,
  scope: CommunityScope,
): Promise<ChatStates> {
  const request = requestTo(
    { kind: sql`c.kind`, status: sql`c.status`, createdBy: sql`c.created_by` },
    sql`cu.org_user_id`,
  );
  const lapsed = subscriptionLapsed(
    { state: sql`sub.state`, mutedUntil: sql`sub.muted_until` },
    sql`now()`,
  );
  const muted = sql`(sub.state = 'muted' and not ${lapsed})`;
  const unread = unreadMessages({
    orgId: sql`cu.org_id`,
    chatId: sql`cu.chat_id`,
    orgUserId: sql`cu.org_user_id`,
    lastReadMessageId: sql`cu.last_read_message_id`,
  });
  const result = await db.execute<ChatStateRecord>(sql`
    select cu.chat_id, cu.last_read_message_id,
      sub.state as subscription_state, sub.muted_until, ${lapsed} as lapsed,
      ${unread} as unread,
      cast(sum(${unreadToward(request, muted, unread)}) over () as int) as unread_total,
      cast(count(*) filter (where ${request}) over () as int) as requests
    from chat_users cu
    join chats c on c.org_id = cu.org_id and c.id = cu.chat_id
    left join subscriptions sub
      on sub.org_id = cu.org_id
      and sub.org_user_id = cu.org_user_id
      and sub.item_type = 'chat'
      and sub.item_id = cu.chat_id
    where cu.org_id = ${scope.orgId}
      and cu.community_id = ${communityId}
      and cu.org_user_id = ${scope.viewerId}
      and cu.left_at is null
    order by cu.chat_id
  `);
  const [first] = result.rows;
  return {
    unread: { unread: first?.unread_total ?? 0, requests: first?.requests ?? 0 },
    chats: result.rows.map((row) => ({
      chatId: row.chat_id,
      unread: row.unread,
      lastReadMessageId: row.last_read_message_id,
      subscription:
        row.subscription_state !== null && !row.lapsed
          ? { state: row.subscription_state, mutedUntil: toDate(row.muted_until) }
          : null,
    })),
  };
}

type BlockRecord = Counted & {
  member: boolean;
  person: PersonBadgeRecord;
  created_at: Date | string;
};

async function readBlocks(
  db: QueryDb,
  ports: ChatsQueryPorts,
  communityId: string,
  query: BlocksQuery,
  scope: CommunityScope,
): Promise<Page<BlockListItem>> {
  const { orgId, viewerId } = scope;
  const result = await db.execute<BlockRecord>(sql`
    with community as (
      select co.id
      from communities co
      where co.org_id = ${orgId}
        and co.id = ${communityId}
        and ${communityMember(viewerStanding(scope), sql`co.id`)}
    ),
    mine as (
      select b.blocked_org_user_id as id, b.community_id, b.created_at
      from blocked_users b
      join community on community.id = b.community_id
      where b.org_id = ${orgId}
        and b.blocker_org_user_id = ${viewerId}
    ),
    ${pagedSelect({
      from: sql`mine`,
      key: sql`m.*`,
      orderBy: sql`m.created_at desc, m.id`,
      request: query,
      counted: { member: sql`exists (select 1 from community)` },
      columns: sql`paged.created_at,
        ${badgeJson(ports.roles.defaults, sql`${orgId}`, sql`paged.id`, sql`paged.community_id`)} as person`,
    })}
  `);
  if (!result.rows[0]?.member) {
    throw new NotFoundError("Community", communityId);
  }
  return toPage(result.rows, query, (row) => ({
    person: toAuthor(orgId, row.person, ports.fileUrls),
    createdAt: toDate(row.created_at),
  }));
}

export class DrizzleChatsQueries implements ChatsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: ChatsQueryPorts,
  ) {}

  async listChats(
    communityId: string,
    query: ChatsQuery,
    scope: CommunityScope,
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

  async getChat(chatId: string, scope: CommunityScope): Promise<ChatDetail> {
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
    scope: CommunityScope,
  ): Promise<Page<MessageListItem>> {
    const read = await readMessages(this.db, this.ports, { chatId }, query, scope);
    if (!read.visible) {
      throw new NotFoundError("Chat", chatId);
    }
    return read.page;
  }

  async getMessage(messageId: string, scope: CommunityScope): Promise<MessageDetail> {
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

  getChatStates(communityId: string, scope: CommunityScope): Promise<ChatStates> {
    return readChatStates(this.db, communityId, scope);
  }

  listBlocks(
    communityId: string,
    query: BlocksQuery,
    scope: CommunityScope,
  ): Promise<Page<BlockListItem>> {
    return readBlocks(this.db, this.ports, communityId, query, scope);
  }
}

translateDbErrors(DrizzleChatsQueries);
