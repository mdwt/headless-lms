---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Chats and messages are read through queries, a chat and a message each have one shape, and the chat routes leave `/api/member`.

**The chat** is the same object from `listChats`, `getChat`, the commands that return a chat and the `chat.updated` event of the stream. It has `id`, `communityId`, `kind` (`direct` or `group`), `status` (`pending`, `open` or `closed`), `createdBy`, `lockedAt`, `lockedBy`, `createdAt`, `updatedAt`, `participants` (each `id`, `firstName`, `lastName`, `displayName`, `headline`, `image`, `imageAssetId`, `imageUrl`, `team`, `roleName`), `request`, `lastReadMessageId`, `unread`, `subscription` (`state`, `mutedUntil`, or null) and `lastMessage` (`id`, `orgUserId`, `body`, `createdAt`, `deletedAt`, or null). The chat's own fields are no longer nested under `chat`, and `orgId` and `participantIds` are gone: read the ids from `participants`. `request` is new: true for a pending direct chat someone else started.

**The message** is the same object from `listMessages`, the commands that return a message and the `message.created` and `message.updated` events of the stream. It has `id`, `communityId`, `chatId`, `orgUserId`, `body`, `replyToId`, `clientId`, `editedAt`, `deletedAt`, `createdAt`, `updatedAt`, `sender` (the fields of a participant), `attachments` (each `assetId`, `url`), `reactions`, `viewerReaction`, `mentions` (each `orgUserId`, `name`) and `flags`: the open flags (each `id`, `reporter`, `reason`, `createdAt`, the shape posts and comments use) for a holder of `communities:moderate` on the community, null for everyone else. `orgId` is gone.

**Moved**

- `listChats`, `GET /api/communities/:communityId/chats` (was `listMemberChats`, `GET /api/member/communities/:communityId/chats`). The page also has `unread` and `requests`, the caller's totals in the community. The query takes `page`, `pageSize`, `requests` and `with`, an org user id that keeps only the direct chat with that person. A caller who is not a member of the community gets 404, no longer 403.
- `getChat`, `GET /api/chats/:chatId` (was `getMemberChat`, `GET /api/member/chats/:chatId`). A caller who is not in the chat gets 404, no longer 403.
- `listMessages`, `GET /api/chats/:chatId/messages` (was `listChatMessages`, `GET /api/member/chats/:chatId/messages`). A caller who is not in the chat gets 404, no longer 403.
- `streamChatEvents`, `GET /api/communities/:communityId/chats/events` (was `streamMemberChatEvents`). `chat.updated` carries `chat` in the shape above, read for each viewer, and no longer `participants` next to it. `message.created` and `message.updated` carry the message in the shape above, with the viewer's own `viewerReaction`.
- `startDirectChat`, `POST /api/communities/:communityId/chats/direct` (was `POST /api/member/chats/direct`) and `startGroupChat`, `POST /api/communities/:communityId/chats/group` (was `POST /api/member/chats/group`). The community is in the path, and `communityId` is no longer a body field. Both return the chat in the shape above.
- `blockMember` and `unblockMember`, `PUT` and `DELETE /api/communities/:communityId/blocks/:orgUserId` (was under `/api/member`).
- `addChatParticipant`, `acceptChat`, `leaveChat`, `sendChatTyping`, `sendChatMessage`, `markChatRead` and `setChatSubscription` are under `/api/chats/:chatId` (was `/api/member/chats/:chatId`). `addChatParticipant` and `acceptChat` return the chat in the shape above. `leaveChat` returns 204 with no body. `sendChatMessage` returns the message in the shape above.
- `editChatMessage`, `deleteChatMessage`, `setMessageReaction`, `clearMessageReaction` and `flagMessage` are under `/api/messages/:messageId` (was `/api/member/messages/:messageId`). `editChatMessage` and `deleteChatMessage` return the message in the shape above.
- `lockChat`, `POST /api/chats/:chatId/lock` (was `lockCommunityChat`, `POST /api/communities/:communityId/chats/:chatId/lock`) and `unlockChat`, `POST /api/chats/:chatId/unlock` (was `unlockCommunityChat`). Both return 204 with no body, in place of the chat row.
- `resolveMessageFlags`, `POST /api/messages/:messageId/flags/resolve` (was `resolveCommunityMessageFlags`, `POST /api/communities/:communityId/messages/:messageId/flags/resolve`). It returns the message in the shape above with status 200, in place of a 204; a moderator reads it without being in the chat.
- `flagMessage` returns the message in the shape above with status 200, in place of the flag with 201. Flagging a message a second time changes nothing.
- The refusals of each command are declared: 400 for an invalid body and for naming yourself, attachments without a message or a request without a message, which the descriptions named as 409 before.

**Removed**

- `getMemberChatUnread`, `GET /api/member/communities/:communityId/chats/unread`. Read `unread` and `requests` from a page of `listChats`, or from the `unread` event of the stream.
- `getMemberDirectChat`, `GET /api/member/communities/:communityId/chats/direct/:orgUserId`. Call `listChats` with `with=<orgUserId>`.
- `getCommunityMessageQueue`, `GET /api/communities/:communityId/message-queue`. Flagged messages are `listFlags` with `type=message`.

**MCP tools**

- `lock_chat` and `unlock_chat` take `chatId` only and return nothing. `dismiss_message_flags` takes `messageId` and `resolution` only and returns the message in the shape above.
- Removed `get_message_moderation_queue`.

**For code built on the packages**

- `@headless-lms/core/discussion` exports `ChatsQueries`, `ChatsPage` and `chatsQueryAccess`. The chat queries take the `CommunityScope` that posts, comments and flags take. `@headless-lms/core/schemas` exports `chatListItemSchema`, `chatDetailSchema`, `chatsQuerySchema`, `messageListItemSchema`, `messageDetailSchema` and `messagesQuerySchema`, with their types in `@headless-lms/core/types`. `messageViewSchema`, `liveMessageSchema`, `MessageView` and `LiveMessage` are gone.
- `DrizzleChatsQueries` signs attachment links with `AssetLinks` from `@headless-lms/core/assets`, passed as `links`.
- `@headless-lms/adapter-db` exports `DrizzleChatsQueries`. `DrizzleDiscussionRepository` no longer has `listChatsForUser`, `chatInboxRow`, `chatUnreadSummary`, `listMessages`, `messageAttachmentsOf`, `listOpenMessageFlags` and `messagesByIds`, and has `latestMessageBody`.
- The server's container has `queries.chats`.
- `ChatService` no longer has `listChats`, `chat`, `directChat`, `unreadSummary`, `messages`, `messageQueue`, `messageViews` and `liveChat`. `send`, `editMessage` and `deleteMessage` return the stored message row. `lock`, `unlock` and `resolveMessageFlags` no longer take a community id. `ChatServiceParams` takes `queries` and no longer `fileUrls`, and `images` needs `ownsImage` only.
- `ChatLiveReads` has `messageFor(messageId, viewer)` and `chatFor(chatId, viewer)` in place of `messageViews` and `liveChat`. The types `ChatListQuery`, `ChatInboxRow`, `LiveChat` and `MessageQueue` are gone, and `ChatListItem` is exported from `@headless-lms/core/types`.
