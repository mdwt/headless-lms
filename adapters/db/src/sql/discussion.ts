import { sql, type SQL } from "drizzle-orm";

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
