import { communityScope, type CommunityScope, type QueryAccess } from '../../shared/queries.js';
import type {
  ChatDetail,
  ChatsPage,
  ChatStates,
  ChatsQuery,
  MessageDetail,
  MessageListItem,
  MessagesQuery,
  Page,
} from '../../types/index.js';

export interface ChatsQueries {
  listChats(communityId: string, query: ChatsQuery, scope: CommunityScope): Promise<ChatsPage>;
  getChat(chatId: string, scope: CommunityScope): Promise<ChatDetail>;
  listMessages(
    chatId: string,
    query: MessagesQuery,
    scope: CommunityScope,
  ): Promise<Page<MessageListItem>>;
  getMessage(messageId: string, scope: CommunityScope): Promise<MessageDetail>;
  getChatStates(communityId: string, scope: CommunityScope): Promise<ChatStates>;
}

export const chatsQueryAccess: QueryAccess<ChatsQueries> = {
  listChats: communityScope,
  getChat: communityScope,
  listMessages: communityScope,
  getMessage: communityScope,
  getChatStates: communityScope,
};
