import type { Actor } from '../../shared/actor.js';
import type { QueryAccess, QueryScope } from '../../shared/queries.js';
import type {
  ChatDetail,
  ChatListItem,
  ChatUnreadSummary,
  ChatsQuery,
  MessageDetail,
  MessageListItem,
  MessagesQuery,
  Page,
} from '../../types/index.js';

export interface PermissionReach {
  org: boolean;
  content: string[];
}

export interface ChatsQueryScope extends QueryScope {
  reads: PermissionReach;
  moderates: PermissionReach;
}

export type ChatsPage = Page<ChatListItem> & ChatUnreadSummary;

export interface ChatsQueries {
  listChats(communityId: string, query: ChatsQuery, scope: ChatsQueryScope): Promise<ChatsPage>;
  getChat(chatId: string, scope: ChatsQueryScope): Promise<ChatDetail>;
  listMessages(
    chatId: string,
    query: MessagesQuery,
    scope: ChatsQueryScope,
  ): Promise<Page<MessageListItem>>;
  getMessage(messageId: string, scope: ChatsQueryScope): Promise<MessageDetail>;
}

export function chatsQueryScope(actor: Actor): ChatsQueryScope {
  return {
    orgId: actor.orgId,
    viewerId: actor.id,
    reads: actor.permissions.where('communities:read'),
    moderates: actor.permissions.where('communities:moderate'),
  };
}

export const chatsQueryAccess: QueryAccess<ChatsQueries> = {
  listChats: (actor) => chatsQueryScope(actor),
  getChat: (actor) => chatsQueryScope(actor),
  listMessages: (actor) => chatsQueryScope(actor),
  getMessage: (actor) => chatsQueryScope(actor),
};
