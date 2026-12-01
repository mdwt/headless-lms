import { and, asc, desc, eq, gt, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { DbExecutor } from "../../client.js";
import type {
  ChatMemberStates,
  ChatUnread,
  MessageReactions,
  ReactionChange,
} from "@headless-lms/core/discussion";
import type {
  Chat,
  ChatUser,
  Logger,
  Message,
  MessageFlag,
  MessageFlagResolution,
  ReactionEmoji,
} from "@headless-lms/core/types";
import {
  blockedUsers,
  chatUsers,
  chats,
  messageAttachments,
  messageFlags,
  messageReactions,
  messages,
  subscriptions,
} from "../../schema/discussion.js";
import { insertedRow } from "../inserted-row.js";

type ChatRow = typeof chats.$inferSelect;
type ChatUserRow = typeof chatUsers.$inferSelect;
type MessageRow = typeof messages.$inferSelect;
type FlagRow = typeof messageFlags.$inferSelect;

function toChat(row: ChatRow): Chat {
  return {
    orgId: row.orgId,
    id: row.id,
    communityId: row.communityId,
    kind: row.kind,
    status: row.status,
    createdBy: row.createdBy,
    lockedAt: row.lockedAt,
    lockedBy: row.lockedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toChatUser(row: ChatUserRow): ChatUser {
  return {
    orgId: row.orgId,
    communityId: row.communityId,
    chatId: row.chatId,
    orgUserId: row.orgUserId,
    joinedAt: row.joinedAt,
    leftAt: row.leftAt,
    lastReadMessageId: row.lastReadMessageId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toMessage(row: MessageRow): Message {
  return {
    orgId: row.orgId,
    id: row.id,
    communityId: row.communityId,
    chatId: row.chatId,
    orgUserId: row.orgUserId,
    body: row.body,
    replyToId: row.replyToId,
    clientId: row.clientId,
    editedAt: row.editedAt,
    deletedAt: row.deletedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toFlag(row: FlagRow): MessageFlag {
  return {
    orgId: row.orgId,
    id: row.id,
    communityId: row.communityId,
    messageId: row.messageId,
    orgUserId: row.orgUserId,
    reason: row.reason,
    resolvedAt: row.resolvedAt,
    resolution: row.resolution,
    resolvedBy: row.resolvedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function lockDirectPair(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  orgUserId: string,
  otherOrgUserId: string,
): Promise<void> {
  const [lo, hi] = [orgUserId, otherOrgUserId].sort();
  await db.execute(sql`
    select pg_advisory_xact_lock(
      hashtext(${`${orgId}:${communityId}`}),
      hashtext(${`${lo}:${hi}`})
    )
  `);
}

export async function findDirectChat(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  orgUserId: string,
  otherOrgUserId: string,
): Promise<Chat | null> {
  const [row] = await db
    .select()
    .from(chats)
    .where(
      and(
        eq(chats.orgId, orgId),
        eq(chats.communityId, communityId),
        eq(chats.kind, "direct"),
        sql`exists (
          select 1 from chat_users cu
          where cu.org_id = ${chats.orgId}
            and cu.chat_id = ${chats.id}
            and cu.org_user_id = ${orgUserId}
        )`,
        sql`exists (
          select 1 from chat_users cu
          where cu.org_id = ${chats.orgId}
            and cu.chat_id = ${chats.id}
            and cu.org_user_id = ${otherOrgUserId}
        )`,
        sql`(
          select count(*) from chat_users cu
          where cu.org_id = ${chats.orgId} and cu.chat_id = ${chats.id}
        ) = 2`,
      ),
    )
    .limit(1);
  return row ? toChat(row) : null;
}

export async function insertChat(
  db: DbExecutor,
  logger: Logger,
  orgId: string,
  chat: Chat,
): Promise<Chat> {
  const [row] = await db
    .insert(chats)
    .values({
      orgId,
      id: chat.id,
      communityId: chat.communityId,
      kind: chat.kind,
      status: chat.status,
      createdBy: chat.createdBy,
      lockedAt: chat.lockedAt,
      lockedBy: chat.lockedBy,
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
    })
    .returning();
  logger.debug("chat inserted", { orgId, chatId: chat.id });
  return toChat(row!);
}

export async function updateChat(
  db: DbExecutor,
  orgId: string,
  id: string,
  patch: Partial<Pick<Chat, "status" | "lockedAt" | "lockedBy">>,
): Promise<Chat | null> {
  const [row] = await db
    .update(chats)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(chats.orgId, orgId), eq(chats.id, id)))
    .returning();
  return row ? toChat(row) : null;
}

export async function findChat(db: DbExecutor, orgId: string, id: string): Promise<Chat | null> {
  const [row] = await db
    .select()
    .from(chats)
    .where(and(eq(chats.orgId, orgId), eq(chats.id, id)))
    .limit(1);
  return row ? toChat(row) : null;
}

export async function activeChatParticipants(
  db: DbExecutor,
  orgId: string,
  chatId: string,
): Promise<string[]> {
  const rows = await db
    .select({ orgUserId: chatUsers.orgUserId })
    .from(chatUsers)
    .where(and(eq(chatUsers.orgId, orgId), eq(chatUsers.chatId, chatId), isNull(chatUsers.leftAt)))
    .orderBy(asc(chatUsers.orgUserId));
  return rows.map((row) => row.orgUserId);
}

export async function chatMemberStates(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  orgUserIds: string[],
  at: Date,
): Promise<ChatMemberStates[]> {
  const ids = [...new Set(orgUserIds)];
  if (ids.length === 0) {
    return [];
  }
  const place: ChatPlaceSql = {
    orgId: sql`${chatUsers.orgId}`,
    chatId: sql`${chatUsers.chatId}`,
    orgUserId: sql`${chatUsers.orgUserId}`,
    lastReadMessageId: sql`${chatUsers.lastReadMessageId}`,
  };
  const request = requestTo(
    { kind: sql`${chats.kind}`, status: sql`${chats.status}`, createdBy: sql`${chats.createdBy}` },
    place.orgUserId,
  );
  const lapsed = subscriptionLapsed(
    { state: sql`${subscriptions.state}`, mutedUntil: sql`${subscriptions.mutedUntil}` },
    sql`${at.toISOString()}::timestamptz`,
  );
  const muted = sql`(${subscriptions.state} = 'muted' and not ${lapsed})`;
  const unread = unreadMessages(place);
  const rows = await db
    .select({
      orgUserId: chatUsers.orgUserId,
      chatId: chatUsers.chatId,
      lastReadMessageId: chatUsers.lastReadMessageId,
      state: subscriptions.state,
      mutedUntil: subscriptions.mutedUntil,
      lapsed: sql<boolean>`${lapsed}`,
      unread,
      unreadTotal: sql<number>`cast(sum(${unreadToward(request, muted, unread)}) over (partition by ${chatUsers.orgUserId}) as int)`,
      requests: sql<number>`cast(count(*) filter (where ${request}) over (partition by ${chatUsers.orgUserId}) as int)`,
    })
    .from(chatUsers)
    .innerJoin(chats, and(eq(chats.orgId, chatUsers.orgId), eq(chats.id, chatUsers.chatId)))
    .leftJoin(
      subscriptions,
      and(
        eq(subscriptions.orgId, chatUsers.orgId),
        eq(subscriptions.orgUserId, chatUsers.orgUserId),
        eq(subscriptions.itemType, "chat"),
        eq(subscriptions.itemId, chatUsers.chatId),
      ),
    )
    .where(
      and(
        eq(chatUsers.orgId, orgId),
        eq(chatUsers.communityId, communityId),
        inArray(chatUsers.orgUserId, ids),
        isNull(chatUsers.leftAt),
      ),
    )
    .orderBy(asc(chatUsers.orgUserId), asc(chatUsers.chatId));
  const byMember = new Map<string, ChatMemberStates>(
    ids.map((id) => [id, { orgUserId: id, unread: { unread: 0, requests: 0 }, chats: [] }]),
  );
  for (const row of rows) {
    const entry = byMember.get(row.orgUserId)!;
    entry.unread = { unread: row.unreadTotal, requests: row.requests };
    entry.chats.push({
      chatId: row.chatId,
      unread: row.unread,
      lastReadMessageId: row.lastReadMessageId,
      subscription:
        row.state !== null && !row.lapsed ? { state: row.state, mutedUntil: row.mutedUntil } : null,
    });
  }
  return [...byMember.values()];
}

export async function findMessageByClientId(
  db: DbExecutor,
  orgId: string,
  chatId: string,
  orgUserId: string,
  clientId: string,
): Promise<Message | null> {
  const [row] = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.orgId, orgId),
        eq(messages.chatId, chatId),
        eq(messages.orgUserId, orgUserId),
        eq(messages.clientId, clientId),
      ),
    )
    .limit(1);
  return row ? toMessage(row) : null;
}

export async function chatParticipants(
  db: DbExecutor,
  orgId: string,
  chatId: string,
): Promise<ChatUser[]> {
  const rows = await db
    .select()
    .from(chatUsers)
    .where(and(eq(chatUsers.orgId, orgId), eq(chatUsers.chatId, chatId)))
    .orderBy(asc(chatUsers.orgUserId));
  return rows.map(toChatUser);
}

export async function joinChat(db: DbExecutor, orgId: string, user: ChatUser): Promise<void> {
  await db
    .insert(chatUsers)
    .values({
      orgId,
      communityId: user.communityId,
      chatId: user.chatId,
      orgUserId: user.orgUserId,
      joinedAt: user.joinedAt,
      leftAt: user.leftAt,
      lastReadMessageId: user.lastReadMessageId,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    })
    .onConflictDoUpdate({
      target: [chatUsers.orgId, chatUsers.chatId, chatUsers.orgUserId],
      set: { leftAt: null, updatedAt: new Date() },
    });
  await touch(db, orgId, user.chatId);
}

export async function markLeftChat(
  db: DbExecutor,
  orgId: string,
  chatId: string,
  orgUserId: string,
  leftAt: Date,
): Promise<void> {
  await db
    .update(chatUsers)
    .set({ leftAt, updatedAt: new Date() })
    .where(
      and(
        eq(chatUsers.orgId, orgId),
        eq(chatUsers.chatId, chatId),
        eq(chatUsers.orgUserId, orgUserId),
      ),
    );
  await touch(db, orgId, chatId);
}

export async function setChatRead(
  db: DbExecutor,
  orgId: string,
  chatId: string,
  orgUserId: string,
  messageId: string,
): Promise<boolean> {
  const rows = await db
    .update(chatUsers)
    .set({ lastReadMessageId: messageId, updatedAt: new Date() })
    .where(
      and(
        eq(chatUsers.orgId, orgId),
        eq(chatUsers.chatId, chatId),
        eq(chatUsers.orgUserId, orgUserId),
        sql`(
          ${chatUsers.lastReadMessageId} is null
          or not exists (
            select 1 from messages cur
            where cur.org_id = ${chatUsers.orgId} and cur.id = ${chatUsers.lastReadMessageId}
          )
          or exists (
            select 1
            from messages target
            join messages cur on cur.org_id = target.org_id
            where target.org_id = ${chatUsers.orgId}
              and target.id = ${messageId}
              and cur.id = ${chatUsers.lastReadMessageId}
              and (target.created_at, target.id) > (cur.created_at, cur.id)
          )
        )`,
      ),
    )
    .returning({ orgUserId: chatUsers.orgUserId });
  return rows.length > 0;
}

export async function chatUnreadFor(
  db: DbExecutor,
  orgId: string,
  chatId: string,
  orgUserId: string,
): Promise<ChatUnread> {
  const readUpTo = sql`coalesce((
    select lr.created_at
    from chat_users cu
    join messages lr on lr.org_id = cu.org_id and lr.id = cu.last_read_message_id
    where cu.org_id = ${orgId}
      and cu.chat_id = ${chatId}
      and cu.org_user_id = ${orgUserId}
  ), '-infinity'::timestamptz)`;
  const [row] = await db
    .select({
      count: sql<number>`cast(count(*) over () as int)`,
      id: messages.id,
      orgUserId: messages.orgUserId,
      body: messages.body,
    })
    .from(messages)
    .where(
      and(
        eq(messages.orgId, orgId),
        eq(messages.chatId, chatId),
        ne(messages.orgUserId, orgUserId),
        isNull(messages.deletedAt),
        gt(messages.createdAt, readUpTo),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);
  return row
    ? {
        count: row.count,
        latest: { messageId: row.id, senderOrgUserId: row.orgUserId, body: row.body },
      }
    : { count: 0, latest: null };
}

export async function insertMessage(
  db: DbExecutor,
  logger: Logger,
  orgId: string,
  message: Message,
): Promise<Message> {
  const [row] = await db
    .insert(messages)
    .values({
      orgId,
      id: message.id,
      communityId: message.communityId,
      chatId: message.chatId,
      orgUserId: message.orgUserId,
      body: message.body,
      replyToId: message.replyToId,
      clientId: message.clientId,
      editedAt: message.editedAt,
      deletedAt: message.deletedAt,
      createdAt: message.createdAt,
      updatedAt: message.updatedAt,
    })
    .returning();
  await touch(db, orgId, message.chatId);
  logger.debug("message inserted", { orgId, messageId: message.id });
  return toMessage(row!);
}

export async function updateMessage(
  db: DbExecutor,
  orgId: string,
  id: string,
  patch: Partial<Pick<Message, "body" | "editedAt" | "deletedAt">>,
): Promise<Message | null> {
  const [row] = await db
    .update(messages)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(messages.orgId, orgId), eq(messages.id, id)))
    .returning();
  if (!row) {
    return null;
  }
  await touch(db, orgId, row.chatId);
  return toMessage(row);
}

export async function findMessage(
  db: DbExecutor,
  orgId: string,
  id: string,
): Promise<Message | null> {
  const [row] = await db
    .select()
    .from(messages)
    .where(and(eq(messages.orgId, orgId), eq(messages.id, id)))
    .limit(1);
  return row ? toMessage(row) : null;
}

export async function latestMessageBody(
  db: DbExecutor,
  orgId: string,
  chatId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ body: messages.body })
    .from(messages)
    .where(and(eq(messages.orgId, orgId), eq(messages.chatId, chatId)))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);
  return row?.body ?? null;
}

export async function attachToMessage(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  messageId: string,
  assetIds: string[],
): Promise<void> {
  if (assetIds.length === 0) {
    return;
  }
  await db.insert(messageAttachments).values(
    assetIds.map((assetId, seq) => ({
      orgId,
      communityId,
      messageId,
      assetId,
      seq,
    })),
  );
}

export async function setMessageReaction(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  messageId: string,
  orgUserId: string,
  emoji: ReactionEmoji | null,
): Promise<ReactionChange> {
  if (emoji === null) {
    const removed = await db
      .delete(messageReactions)
      .where(
        and(
          eq(messageReactions.orgId, orgId),
          eq(messageReactions.messageId, messageId),
          eq(messageReactions.orgUserId, orgUserId),
        ),
      )
      .returning({ orgUserId: messageReactions.orgUserId });
    return { inserted: false, changed: removed.length > 0 };
  }
  const [row] = await db
    .insert(messageReactions)
    .values({ orgId, communityId, messageId, orgUserId, emoji })
    .onConflictDoUpdate({
      target: [messageReactions.orgId, messageReactions.messageId, messageReactions.orgUserId],
      set: { emoji, updatedAt: new Date() },
      setWhere: sql`${messageReactions.emoji} is distinct from excluded.emoji`,
    })
    .returning({ inserted: insertedRow });
  return { inserted: row?.inserted === true, changed: row !== undefined };
}

export async function messageReactionsOf(
  db: DbExecutor,
  orgId: string,
  messageIds: string[],
  viewerId: string,
): Promise<Record<string, MessageReactions>> {
  if (messageIds.length === 0) {
    return {};
  }
  const rows = await db
    .select({
      messageId: messageReactions.messageId,
      emoji: messageReactions.emoji,
      count: sql<number>`cast(count(*) as int)`,
      mine: sql<boolean>`bool_or(${messageReactions.orgUserId} = ${viewerId})`,
    })
    .from(messageReactions)
    .where(
      and(
        eq(messageReactions.orgId, orgId),
        inArray(messageReactions.messageId, [...new Set(messageIds)]),
      ),
    )
    .groupBy(messageReactions.messageId, messageReactions.emoji);
  const byMessage: Record<string, MessageReactions> = {};
  for (const row of rows) {
    const entry = (byMessage[row.messageId] ??= { reactions: {} });
    entry.reactions[row.emoji] = row.count;
    if (row.mine) {
      entry.viewerReaction = row.emoji;
    }
  }
  return byMessage;
}

export async function blockMember(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  blockerOrgUserId: string,
  blockedOrgUserId: string,
): Promise<boolean> {
  const inserted = await db
    .insert(blockedUsers)
    .values({ orgId, communityId, blockerOrgUserId, blockedOrgUserId })
    .onConflictDoNothing()
    .returning({ blockerOrgUserId: blockedUsers.blockerOrgUserId });
  return inserted.length > 0;
}

export async function unblockMember(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  blockerOrgUserId: string,
  blockedOrgUserId: string,
): Promise<boolean> {
  const deleted = await db
    .delete(blockedUsers)
    .where(
      and(
        eq(blockedUsers.orgId, orgId),
        eq(blockedUsers.communityId, communityId),
        eq(blockedUsers.blockerOrgUserId, blockerOrgUserId),
        eq(blockedUsers.blockedOrgUserId, blockedOrgUserId),
      ),
    )
    .returning({ blockerOrgUserId: blockedUsers.blockerOrgUserId });
  return deleted.length > 0;
}

export async function isBlocked(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  a: string,
  b: string,
): Promise<boolean> {
  const [row] = await db
    .select({ blockerOrgUserId: blockedUsers.blockerOrgUserId })
    .from(blockedUsers)
    .where(
      and(
        eq(blockedUsers.orgId, orgId),
        eq(blockedUsers.communityId, communityId),
        or(
          and(eq(blockedUsers.blockerOrgUserId, a), eq(blockedUsers.blockedOrgUserId, b)),
          and(eq(blockedUsers.blockerOrgUserId, b), eq(blockedUsers.blockedOrgUserId, a)),
        ),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function anyBlockedAmong(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  orgUserIds: string[],
): Promise<boolean> {
  if (orgUserIds.length < 2) {
    return false;
  }
  const [row] = await db
    .select({ blockerOrgUserId: blockedUsers.blockerOrgUserId })
    .from(blockedUsers)
    .where(
      and(
        eq(blockedUsers.orgId, orgId),
        eq(blockedUsers.communityId, communityId),
        inArray(blockedUsers.blockerOrgUserId, orgUserIds),
        inArray(blockedUsers.blockedOrgUserId, orgUserIds),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function blockedWith(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  orgUserId: string,
  otherIds: string[],
): Promise<string[]> {
  if (otherIds.length === 0) {
    return [];
  }
  const rows = await db
    .select({
      blocker: blockedUsers.blockerOrgUserId,
      blocked: blockedUsers.blockedOrgUserId,
    })
    .from(blockedUsers)
    .where(
      and(
        eq(blockedUsers.orgId, orgId),
        eq(blockedUsers.communityId, communityId),
        or(
          and(
            eq(blockedUsers.blockerOrgUserId, orgUserId),
            inArray(blockedUsers.blockedOrgUserId, otherIds),
          ),
          and(
            eq(blockedUsers.blockedOrgUserId, orgUserId),
            inArray(blockedUsers.blockerOrgUserId, otherIds),
          ),
        ),
      ),
    );
  return [...new Set(rows.map((row) => (row.blocker === orgUserId ? row.blocked : row.blocker)))];
}

export async function insertMessageFlag(
  db: DbExecutor,
  orgId: string,
  flag: MessageFlag,
): Promise<MessageFlag | null> {
  const [row] = await db
    .insert(messageFlags)
    .values({
      orgId,
      id: flag.id,
      communityId: flag.communityId,
      messageId: flag.messageId,
      orgUserId: flag.orgUserId,
      reason: flag.reason,
      resolvedAt: flag.resolvedAt,
      resolution: flag.resolution,
      resolvedBy: flag.resolvedBy,
      createdAt: flag.createdAt,
      updatedAt: flag.updatedAt,
    })
    .onConflictDoNothing()
    .returning();
  return row ? toFlag(row) : null;
}

export async function findMessageFlag(
  db: DbExecutor,
  orgId: string,
  messageId: string,
  orgUserId: string,
): Promise<MessageFlag | null> {
  const [row] = await db
    .select()
    .from(messageFlags)
    .where(
      and(
        eq(messageFlags.orgId, orgId),
        eq(messageFlags.messageId, messageId),
        eq(messageFlags.orgUserId, orgUserId),
      ),
    )
    .limit(1);
  return row ? toFlag(row) : null;
}

export async function chatSummaries(
  db: DbExecutor,
  orgId: string,
  chatIds: string[],
): Promise<{ chat: Chat; participantIds: string[] }[]> {
  if (chatIds.length === 0) {
    return [];
  }
  const rows = await db
    .select()
    .from(chats)
    .where(and(eq(chats.orgId, orgId), inArray(chats.id, chatIds)));
  const people = await db
    .select({ chatId: chatUsers.chatId, orgUserId: chatUsers.orgUserId })
    .from(chatUsers)
    .where(
      and(eq(chatUsers.orgId, orgId), inArray(chatUsers.chatId, chatIds), isNull(chatUsers.leftAt)),
    );
  const byChat = new Map<string, string[]>();
  for (const person of people) {
    const list = byChat.get(person.chatId) ?? [];
    list.push(person.orgUserId);
    byChat.set(person.chatId, list);
  }
  return rows.map((row) => ({
    chat: toChat(row),
    participantIds: (byChat.get(row.id) ?? []).sort(),
  }));
}

export async function resolveOpenFlagsForChat(
  db: DbExecutor,
  orgId: string,
  chatId: string,
  resolved: { resolvedAt: Date; resolvedBy: string; resolution: MessageFlagResolution },
): Promise<void> {
  const inChat = db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.orgId, orgId), eq(messages.chatId, chatId)));
  await db
    .update(messageFlags)
    .set({
      resolvedAt: resolved.resolvedAt,
      resolvedBy: resolved.resolvedBy,
      resolution: resolved.resolution,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(messageFlags.orgId, orgId),
        inArray(messageFlags.messageId, inChat),
        isNull(messageFlags.resolvedAt),
      ),
    );
}

export async function resolveMessageFlags(
  db: DbExecutor,
  orgId: string,
  messageId: string,
  resolved: { resolvedAt: Date; resolvedBy: string; resolution: MessageFlagResolution },
): Promise<number> {
  const updated = await db
    .update(messageFlags)
    .set({
      resolvedAt: resolved.resolvedAt,
      resolvedBy: resolved.resolvedBy,
      resolution: resolved.resolution,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(messageFlags.orgId, orgId),
        eq(messageFlags.messageId, messageId),
        isNull(messageFlags.resolvedAt),
      ),
    )
    .returning({ id: messageFlags.id });
  return updated.length;
}

export interface ChatPlaceSql {
  orgId: SQL;
  chatId: SQL;
  orgUserId: SQL;
  lastReadMessageId: SQL;
}

export function requestTo(
  chat: { kind: SQL; status: SQL; createdBy: SQL },
  orgUserId: SQL,
): SQL<boolean> {
  return sql<boolean>`(${chat.kind} = 'direct' and ${chat.status} = 'pending' and ${chat.createdBy} is distinct from ${orgUserId})`;
}

export function subscriptionLapsed(
  subscription: { state: SQL; mutedUntil: SQL },
  at: SQL,
): SQL<boolean> {
  return sql<boolean>`coalesce(${subscription.state} = 'muted' and ${subscription.mutedUntil} <= ${at}, false)`;
}

export function unreadMessages(place: ChatPlaceSql): SQL<number> {
  return sql<number>`cast((
    select count(*)
    from messages um_sent
    where um_sent.org_id = ${place.orgId}
      and um_sent.chat_id = ${place.chatId}
      and um_sent.org_user_id <> ${place.orgUserId}
      and um_sent.deleted_at is null
      and (
        ${place.lastReadMessageId} is null
        or um_sent.created_at > coalesce((
          select um_read.created_at
          from messages um_read
          where um_read.org_id = ${place.orgId}
            and um_read.id = ${place.lastReadMessageId}
        ), '-infinity'::timestamptz)
      )
  ) as int)`;
}

export function unreadToward(request: SQL, muted: SQL, unread: SQL): SQL<number> {
  return sql<number>`(case when ${request} then 1 when ${muted} then 0 else ${unread} end)`;
}

async function touch(db: DbExecutor, orgId: string, chatId: string): Promise<void> {
  await db
    .update(chats)
    .set({ updatedAt: new Date() })
    .where(and(eq(chats.orgId, orgId), eq(chats.id, chatId)));
}
