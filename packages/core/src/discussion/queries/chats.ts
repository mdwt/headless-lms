import type { QueryAccess } from '../../shared/queries.js';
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
import { communityScope, type CommunityScope } from './scope.js';

export type ChatsPage = Page<ChatListItem> & ChatUnreadSummary;

export interface ChatsQueries {
  listChats(communityId: string, query: ChatsQuery, scope: CommunityScope): Promise<ChatsPage>;
  getChat(chatId: string, scope: CommunityScope): Promise<ChatDetail>;
  listMessages(
    chatId: string,
    query: MessagesQuery,
    scope: CommunityScope,
  ): Promise<Page<MessageListItem>>;
  getMessage(messageId: string, scope: CommunityScope): Promise<MessageDetail>;
}

export const chatsQueryAccess: QueryAccess<ChatsQueries> = {
  listChats: communityScope,
  getChat: communityScope,
  listMessages: communityScope,
  getMessage: communityScope,
};
