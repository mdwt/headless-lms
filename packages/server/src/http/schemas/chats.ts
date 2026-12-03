import { z } from 'zod';
import type {
  BlocksQuery as DomainBlocksQuery,
  ChatsQuery as DomainChatsQuery,
  MessagesQuery as DomainMessagesQuery,
  Page,
} from '@headless-lms/core/types';
import {
  blockListItemSchema,
  chatDetailSchema,
  chatListItemSchema,
  chatLiveEventSchema,
  chatsPageSchema,
  idSchema,
  messageDetailSchema,
  messageFlagResolutionSchema,
  messageFlagSchema,
  messageListItemSchema,
} from '@headless-lms/core/schemas';
import { PageQuery, paginated, queryBoolean, type Matches } from './shared.js';

export const ChatListItem = chatListItemSchema;
export type ChatListItem = z.infer<typeof ChatListItem>;

export const ChatDetail = chatDetailSchema;
export type ChatDetail = z.infer<typeof ChatDetail>;

export const ChatsPage = chatsPageSchema;
export type ChatsPage = z.infer<typeof ChatsPage>;

export const ChatsQuery = PageQuery.extend({
  requests: queryBoolean()
    .optional()
    .describe(
      '`true` for only the pending message requests to you, `false` for every other chat. Omit it for all of them.',
    ),
  with: idSchema
    .optional()
    .describe(
      'An org user id. Keeps only your direct chat with that person, so the page has one row or none.',
    ),
}).strict();
export type ChatsQuery = z.infer<typeof ChatsQuery>;
type _ChatsQueryMatches = Matches<DomainChatsQuery, ChatsQuery>;

export const MessageListItem = messageListItemSchema;
export type MessageListItem = z.infer<typeof MessageListItem>;

export const MessageDetail = messageDetailSchema;
export type MessageDetail = z.infer<typeof MessageDetail>;

export const MessagesPage = paginated(MessageListItem);
export type MessagesPage = z.infer<typeof MessagesPage>;
type _MessagesPageMatches = Matches<Page<z.infer<typeof messageListItemSchema>>, MessagesPage>;

export const MessagesQuery = PageQuery;
type _MessagesQueryMatches = Matches<DomainMessagesQuery, z.infer<typeof MessagesQuery>>;

export const BlockListItem = blockListItemSchema;
export type BlockListItem = z.infer<typeof BlockListItem>;

export const BlocksPage = paginated(BlockListItem);
export type BlocksPage = z.infer<typeof BlocksPage>;
type _BlocksPageMatches = Matches<Page<z.infer<typeof blockListItemSchema>>, BlocksPage>;

export const BlocksQuery = PageQuery;
type _BlocksQueryMatches = Matches<DomainBlocksQuery, z.infer<typeof BlocksQuery>>;

export const MessageFlag = messageFlagSchema;
export const ChatLiveEvent = chatLiveEventSchema;

const MessageBody = z.string().trim().max(10_000);
const Attachments = z
  .array(idSchema)
  .max(10)
  .default([])
  .describe('Up to 10 ready images you uploaded through `requestUpload` with `source: member`');

export const StartDirectChat = z
  .object({
    orgUserId: idSchema.describe('The person to talk to'),
    body: MessageBody.nullable().describe(
      'The text of the first message. Null or empty with attachments sends a message of only the attachments. Null with no attachments opens the chat without a message; a new chat that starts as a message request needs one.',
    ),
    assetIds: Attachments,
  })
  .strict();

export const StartGroupChat = z
  .object({
    orgUserIds: z
      .array(idSchema)
      .min(2)
      .max(99)
      .describe(
        "The people to add besides you. The chat may not exceed the community's group size.",
      ),
  })
  .strict();

export const SendMessage = z
  .object({
    body: MessageBody.describe('The text. Empty for a message of only its attachments.'),
    replyToId: idSchema
      .nullable()
      .default(null)
      .describe('A message in the same chat this one answers'),
    assetIds: Attachments,
    clientId: z
      .uuid()
      .optional()
      .describe(
        'Your id for this send. Sending again with the same id returns the message already sent.',
      ),
  })
  .strict();

export const EditMessage = z
  .object({
    body: MessageBody.describe(
      'The new text. Empty clears the text of a message that has attachments.',
    ),
  })
  .strict();
export const MarkRead = z
  .object({ messageId: idSchema.describe('The newest message you have read in this chat') })
  .strict();
export const OrgUserBody = z.object({ orgUserId: idSchema }).strict();
export const AddChatParticipant = z
  .object({ orgUserId: idSchema.describe('The person to add to the chat') })
  .strict();
export const ResolveMessageFlags = z
  .object({
    resolution: messageFlagResolutionSchema
      .extract(['dismissed'])
      .describe(
        '`dismissed` closes the open flags and leaves the message up. Deleting the message or locking the chat resolves its flags as `deleted` or `locked` instead.',
      ),
  })
  .strict();

export const ChatIdParam = z.object({ chatId: z.string().describe('The chat id.') });
export const MessageIdParam = z.object({ messageId: z.string().describe('The message id.') });
export const CommunityParam = z.object({ communityId: z.string().describe('The community id.') });
export const BlockParam = z.object({
  communityId: z.string().describe('The community id.'),
  orgUserId: z.string().describe('The person to block or unblock'),
});
