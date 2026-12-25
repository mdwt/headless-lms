import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';
import { sse } from '../sse.js';
import {
  AddChatParticipant,
  BlockParam,
  BlocksPage,
  BlocksQuery,
  ChatDetail,
  ChatIdParam,
  ChatLiveEvent,
  ChatsPage,
  ChatsQuery,
  CommunityParam,
  EditMessage,
  FlagReason,
  MarkRead,
  MessageDetail,
  MessageIdParam,
  MessagesPage,
  MessagesQuery,
  ResolveMessageFlags,
  SendMessage,
  SetMute,
  SetReaction,
  StartDirectChat,
  StartGroupChat,
  refusals,
} from '../schemas/index.js';

const MEMBER =
  'For a member of the community: a person with an active grant that opens it while it is published, or who holds `communities:read` on it.';
const PARTICIPANT = `For a person who is in the chat now and is a member of its community.`;
const CHAT_SHAPE =
  'the chat with its participants (name, profile photo and team role on the community), its last message, your unread count, your read mark, your mute while it applies and whether it is a message request to you';
const MESSAGE_SHAPE =
  'the message with its sender (name, profile photo and team role on the community), signed links to its ready attachments, the reaction counts with your own reaction, and the people it mentions by name';

export async function chatRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const chats = container.chats;
  const queries = container.queries.chats;
  const tags = ['Chats'];

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/chats',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listChats',
      tags,
      summary: 'Your chats in a community',
      description: `${MEMBER} Anyone else gets 404, as for a community that does not exist. Returns a page of the chats you are in now, one row per chat: ${CHAT_SHAPE}. The body of a deleted last message, or of one with only attachments, is empty; \`deletedAt\` tells them apart. The page also carries your totals for the whole community, whatever the filters and the page: \`unread\` and \`requests\`. \`requests=true\` keeps only the pending message requests to you and \`requests=false\` every other chat; \`with\` keeps only your direct chat with one person. The filters are combined and apply before paging. The list has one order, most recently changed first. 400 when a query parameter is invalid. 403 when you are not an active person of the organization.`,
      params: CommunityParam,
      querystring: ChatsQuery,
      response: { 200: ChatsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) =>
      queries.listChats(req.params.communityId, req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/chats/events',
    preHandler: app.requireOrgSession,
    config: { eventStream: true },
    schema: {
      operationId: 'streamChatEvents',
      tags,
      summary: 'Stream your chat events in a community',
      description: `${MEMBER} Anyone else gets 403, and 404 when the community does not exist. A server-sent event stream of the changes to the chats you are in. It starts with \`ready\` and your \`unread\` totals; load your chats on \`ready\` and on \`resync\`. \`chat.updated\` carries the chat as \`getChat\` returns it to you, and \`message.created\` and \`message.updated\` carry the message as \`listMessages\` returns it to you. \`chat.state\` carries your unread count, read mark and mute in one chat, and \`chat.removed\` a chat you are no longer in. A \`: ping\` comment every 25 s keeps the stream open. It ends with \`closed\` when the server shuts down. 503 when this server has no live delivery.`,
      params: CommunityParam,
      response: {
        200: { content: { 'text/event-stream': { schema: ChatLiveEvent } } },
        ...refusals(403, 404, 503),
      },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const events = await chats.watch(req.params.communityId, actor);
      await sse(reply, events);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/chats/direct',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'startDirectChat',
      tags,
      summary: 'Start a direct chat, or return the one that already exists',
      description: `${MEMBER} Starts your direct chat with another member of the community, or finds the one the two of you already have; a body is sent into it as a message, and you rejoin it if you had left. A new chat starts \`pending\`, as a message request, when the community is set so a first message is a request and neither of you is team there; otherwise it starts \`open\`. Emits \`discussion.chat.created\` for a new chat, \`discussion.chat.updated\` when you rejoin, and \`discussion.message.sent\` for the message. Returns the chat as \`getChat\` reads it afterwards. 400 when the body is invalid, when you name yourself, when the message has neither text nor attachments, or when a new request has no message. 403 when you or the other person is not a member, when direct messages are off, when the community's settings do not let you message that person, when one of you blocked the other, or when the existing chat is locked or is your own request still waiting. 404 when the community does not exist or an attachment is not an image you uploaded. 409 when the chat changed while the message was being sent.`,
      params: CommunityParam,
      body: StartDirectChat,
      response: { 200: ChatDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const chat = await chats.startDirect(
        { ...req.body, communityId: req.params.communityId },
        actor,
      );
      return queries.getChat(chat.id, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/chats/group',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'startGroupChat',
      tags,
      summary: 'Start a group chat',
      description: `${MEMBER} Starts an open group chat with you and the people named, and emits \`discussion.chat.created\` and one \`discussion.chat.participant.added\` for each of them. Returns the chat as \`getChat\` reads it afterwards. 400 when the body is invalid or fewer than two other people are named. 403 when you or one of them is not a member, when direct messages or group chats are off, when the community's settings do not let you message one of them, or when any two of the people blocked each other. 404 when the community does not exist. 409 when the group would exceed the community's group size.`,
      params: CommunityParam,
      body: StartGroupChat,
      response: { 201: ChatDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const chat = await chats.startGroup(
        { ...req.body, communityId: req.params.communityId },
        actor,
      );
      return reply.code(201).send(await queries.getChat(chat.id, actor));
    },
  });

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/blocks',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listBlocks',
      tags,
      summary: 'The people you blocked in a community',
      description: `${MEMBER} Anyone else gets 404, as for a community that does not exist. Returns a page of the blocks you made in the community, one row per person you blocked: the person (name, profile photo and team role on the community) and when you blocked them. Blocks other people made of you are not listed. Newest block first; there is no other sort. 400 when a query parameter is invalid. 403 when you are not an active person of the organization.`,
      params: CommunityParam,
      querystring: BlocksQuery,
      response: { 200: BlocksPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) =>
      queries.listBlocks(req.params.communityId, req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'PUT',
    url: '/api/communities/:communityId/blocks/:orgUserId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'blockMember',
      tags,
      summary: 'Block a person in a community',
      description: `${MEMBER} Records your block of another member of the community. While it stands, a message from either of you to the other is refused there (403 on send), in a direct chat and in a group chat you share, and neither of you can start a chat with the other. The chats you already share keep their status and their messages. Blocking the same person again changes nothing. A new block emits \`discussion.member.blocked\`, which has no public form: it is no automation trigger or webhook event, and the blocked person is not told. 400 when you name yourself. 403 when you or the other person is not a member. 404 when the community does not exist.`,
      params: BlockParam,
      response: { 204: z.void(), ...refusals(400, 403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await chats.block(req.params.communityId, req.params.orgUserId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/communities/:communityId/blocks/:orgUserId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'unblockMember',
      tags,
      summary: 'Unblock a person in a community',
      description: `${MEMBER} Deletes your block of the person in the community; a block they made of you stays. Messages between you are accepted again once neither block stands. The chats you share are not changed, so a locked chat stays locked. Unblocking a person you did not block changes nothing. Lifting a block emits \`discussion.member.unblocked\`, which has no public form. 400 when you name yourself. 403 when you are not a member. 404 when the community does not exist.`,
      params: BlockParam,
      response: { 204: z.void(), ...refusals(400, 403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await chats.unblock(req.params.communityId, req.params.orgUserId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/chats/:chatId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getChat',
      tags,
      summary: 'One of your chats',
      description: `${PARTICIPANT} Anyone else gets 404, a moderator of the community included, as for a chat that does not exist. Returns one chat in the shape of a row of \`listChats\`: ${CHAT_SHAPE}. 403 when you are not an active person of the organization.`,
      params: ChatIdParam,
      response: { 200: ChatDetail, ...refusals(403, 404) },
    },
    handler: async (req) => queries.getChat(req.params.chatId, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/chats/:chatId/participants',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'addChatParticipant',
      tags,
      summary: 'Add a person to a group chat you are in',
      description: `${PARTICIPANT} No permission is needed; 403 for anyone else. Adds another member of the community to the group chat, or brings back one who left, and emits \`discussion.chat.participant.added\`. Returns the chat as \`getChat\` reads it afterwards. 400 when the body is invalid. 403 when you are not in the chat, when you or the person is not a member, when direct messages or group chats are off, when the community's settings do not let you message the person, or when the person and someone in the chat blocked each other. 404 when the chat does not exist. 409 when the chat is a direct chat, when the person is already in it, or when it is full.`,
      params: ChatIdParam,
      body: AddChatParticipant,
      response: { 200: ChatDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await chats.addParticipant(req.params.chatId, req.body.orgUserId, actor);
      return queries.getChat(req.params.chatId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/chats/:chatId/leave',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'leaveChat',
      tags,
      summary: 'Leave a chat',
      description: `${PARTICIPANT} No permission is needed; 403 for anyone else. Takes you out of the chat, which stays for the others with its messages, and emits \`discussion.chat.updated\`. The chat no longer appears in your list and \`getChat\` answers 404 for it. 403 when you are not in the chat or not a member of its community. 404 when the chat does not exist.`,
      params: ChatIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      await chats.leave(req.params.chatId, await resolveActor(container, req));
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/chats/:chatId/accept',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'acceptChat',
      tags,
      summary: 'Accept a message request',
      description: `For the person a message request was sent to, while they are in the chat and a member of its community; no permission is needed. 403 for anyone else, the person who sent the request included. Opens the pending direct chat for both people and emits \`discussion.chat.updated\`. Returns the chat as \`getChat\` reads it afterwards. 403 when you started the request, are not in the chat or are not a member of its community. 404 when the chat does not exist. 409 when the chat is not a pending request.`,
      params: ChatIdParam,
      response: { 200: ChatDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await chats.accept(req.params.chatId, actor);
      return queries.getChat(req.params.chatId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/chats/:chatId/decline',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'declineChat',
      tags,
      summary: 'Decline a message request',
      description: `For the person a message request was sent to, while they are in the chat and a member of its community; no permission is needed. 403 for anyone else, the person who sent the request included. Closes the pending direct chat and emits \`discussion.chat.updated\`. Nobody can send in a closed chat, so the sender cannot send another request to you in this community; \`startDirectChat\` returns the closed chat. Returns the chat as \`getChat\` reads it afterwards. 403 when you started the request, are not in the chat or are not a member of its community. 404 when the chat does not exist. 409 when the chat is not a pending request.`,
      params: ChatIdParam,
      response: { 200: ChatDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await chats.decline(req.params.chatId, actor);
      return queries.getChat(req.params.chatId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/chats/:chatId/typing',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'sendChatTyping',
      tags,
      summary: 'Tell the chat you are typing',
      description: `${PARTICIPANT} No permission is needed; 403 for anyone else. Sends a \`typing\` event to the other participants' event streams that lasts 5 s; a repeat within 2 s is dropped. Nothing is stored and no domain event is emitted, and nothing is sent when this server has no live delivery. 403 when you are not in the chat, are not a member of its community, or the chat is locked. 404 when the chat does not exist.`,
      params: ChatIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await chats.typing(req.params.chatId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/chats/:chatId/messages',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listMessages',
      tags,
      summary: 'The messages in a chat',
      description: `${PARTICIPANT} Anyone else gets 404, a moderator of the community included, as for a chat that does not exist. Returns a page of the chat's messages, deleted ones included, each as ${MESSAGE_SHAPE}. A deleted message has \`deletedAt\` set, an empty body, no attachments and no mentions, for every caller; a message of only attachments has an empty body too; a moderator reads a flagged deleted message through \`listFlags\`. There are no filters, and the list has one order, newest first. 400 when a query parameter is invalid. 403 when you are not an active person of the organization.`,
      params: ChatIdParam,
      querystring: MessagesQuery,
      response: { 200: MessagesPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) =>
      queries.listMessages(req.params.chatId, req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/chats/:chatId/messages',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'sendChatMessage',
      tags,
      summary: 'Send a message',
      description: `${PARTICIPANT} Writes the message with its attachments, records the participants it mentions and emits \`discussion.message.sent\`; a reply to a message request opens the chat and also emits \`discussion.chat.updated\`. Sending again with the same \`clientId\` writes nothing and returns the message already sent. Returns ${MESSAGE_SHAPE}, as \`listMessages\` reads it afterwards. 400 when the body is invalid or the message has neither text nor attachments. 403 when you are not in the chat or not a member of its community, when direct messages are off, when the chat is locked, when it is your own request still waiting, when the community's settings do not let you message the other people, or when you and a recipient blocked each other. 404 when the chat does not exist, when an attachment is not an image you uploaded, or when \`replyToId\` is not a message of this chat. 409 when someone joined the chat while the message was being sent; send it again.`,
      params: ChatIdParam,
      body: SendMessage,
      response: { 201: MessageDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const message = await chats.send(req.params.chatId, req.body, actor);
      return reply.code(201).send(await queries.getMessage(message.id, actor));
    },
  });

  r.route({
    method: 'POST',
    url: '/api/chats/:chatId/read',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'markChatRead',
      tags,
      summary: 'Mark a chat read up to a message',
      description: `${PARTICIPANT} No permission is needed; 403 for anyone else. Moves your read mark in the chat to the message and emits \`discussion.chat.read\`. The mark only moves forward: naming a message older than the mark changes nothing and emits nothing. 400 when the body is invalid. 403 when you are not in the chat or not a member of its community. 404 when the chat does not exist or the message is not in it.`,
      params: ChatIdParam,
      body: MarkRead,
      response: { 204: z.void(), ...refusals(400, 403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await chats.markRead(req.params.chatId, req.body.messageId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/chats/:chatId/subscription',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'setChatSubscription',
      tags,
      summary: 'Mute a chat, or clear your mute',
      description: `${PARTICIPANT} No permission is needed; 403 for anyone else. \`muted\` stops the chat's messages notifying you and leaves its unread messages out of your unread total, until \`mutedUntil\` when one is given; a mention still notifies you. \`none\` clears the mute. Emits \`discussion.chat.muted\`. 400 when the body is invalid. 403 when you are not in the chat or not a member of its community. 404 when the chat does not exist.`,
      params: ChatIdParam,
      body: SetMute,
      response: { 204: z.void(), ...refusals(400, 403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.subscriptions.setChat(req.params.chatId, req.body, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/chats/:chatId/lock',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'lockChat',
      tags,
      summary: 'Lock a chat',
      description: `Requires \`communities:moderate\` on the chat's community and being a member of it; 403 otherwise. Stops everyone sending, editing and typing in the chat until it is unlocked, resolves the open flags on its messages as \`locked\`, and emits \`discussion.chat.updated\`. Locking a locked chat changes nothing. 404 when the chat does not exist.`,
      params: ChatIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      await chats.lock(req.params.chatId, await resolveActor(container, req));
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/chats/:chatId/unlock',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'unlockChat',
      tags,
      summary: 'Unlock a chat',
      description: `Requires \`communities:moderate\` on the chat's community and being a member of it; 403 otherwise. Lets the participants send and edit messages again and emits \`discussion.chat.updated\`. Flags resolved by the lock stay resolved. Unlocking a chat that is not locked changes nothing. 404 when the chat does not exist.`,
      params: ChatIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      await chats.unlock(req.params.chatId, await resolveActor(container, req));
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/messages/:messageId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'editChatMessage',
      tags,
      summary: 'Edit your own message',
      description: `For the sender, while they are in the chat and a member of its community. Replaces the body, sets \`editedAt\`, records the participants it now mentions and emits \`discussion.message.updated\` naming the newly mentioned ones. A body equal to the current one changes nothing and emits nothing. An empty body clears the text of a message that has attachments. Returns ${MESSAGE_SHAPE}, as \`listMessages\` reads it afterwards. 400 when the body is invalid, or empty for a message without attachments. 403 when the message is not yours, when you are not in the chat or not a member of its community, or when the chat is locked. 404 when the message does not exist. 409 when the message is deleted.`,
      params: MessageIdParam,
      body: EditMessage,
      response: { 200: MessageDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await chats.editMessage(req.params.messageId, req.body.body, actor);
      return queries.getMessage(req.params.messageId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/messages/:messageId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'deleteChatMessage',
      tags,
      summary: 'Delete your message, or one in a community you moderate',
      description: `For the sender while they are in the chat and it is not locked, or for a holder of \`communities:moderate\` on the community, in the chat or not; both must be members of the community. Marks the message deleted and keeps it in the history, removes its mentions, resolves its open flags as \`deleted\` and emits \`discussion.message.deleted\`. Returns the message as \`getMessage\` reads it afterwards: with an empty body and no attachments. 403 when you are neither, or are not a member of the community. 404 when the message does not exist. 409 when it is already deleted.`,
      params: MessageIdParam,
      response: { 200: MessageDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await chats.deleteMessage(req.params.messageId, actor);
      return queries.getMessage(req.params.messageId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/messages/:messageId/reaction',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'setMessageReaction',
      tags,
      summary: 'Set your reaction on a message',
      description: `${PARTICIPANT} Sets your one reaction on the message, in place of any you had. Emits \`discussion.message.reactions.changed\` when it changed, and \`discussion.message.reaction.added\` when you had none before. Returns ${MESSAGE_SHAPE}, as \`getMessage\` reads it afterwards, with its reaction counts and your own reaction. 400 when the body is invalid. 403 when you are not in the chat or not a member of its community. 404 when the message does not exist.`,
      params: MessageIdParam,
      body: SetReaction,
      response: { 200: MessageDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await chats.setReaction(req.params.messageId, req.body.emoji, actor);
      return queries.getMessage(req.params.messageId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/messages/:messageId/reaction',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'clearMessageReaction',
      tags,
      summary: 'Withdraw your reaction from a message',
      description: `${PARTICIPANT} Deletes your reaction on the message and emits \`discussion.message.reactions.changed\`; without a reaction it changes nothing. Returns ${MESSAGE_SHAPE}, as \`getMessage\` reads it afterwards. 403 when you are not in the chat or not a member of its community. 404 when the message does not exist.`,
      params: MessageIdParam,
      response: { 200: MessageDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await chats.setReaction(req.params.messageId, null, actor);
      return queries.getMessage(req.params.messageId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/messages/:messageId/flags',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'flagMessage',
      tags,
      summary: 'Flag a message for the moderators',
      description: `${PARTICIPANT} Records your flag on the message with its reason and emits \`discussion.message.reported\`. Each person has one open flag per message: flagging it again while theirs is open changes nothing and emits nothing; once theirs is resolved, a new flag is recorded. Returns the message as \`getMessage\` reads it afterwards. A moderator reads the flags through \`listFlags\`. 400 when the body is invalid. 403 when you are not in the chat or not a member of its community. 404 when the message does not exist.`,
      params: MessageIdParam,
      body: FlagReason,
      response: { 200: MessageDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await chats.flagMessage(req.params.messageId, req.body.reason, actor);
      return container.queries.chats.getMessage(req.params.messageId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/messages/:messageId/flags/resolve',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'resolveMessageFlags',
      tags,
      summary: 'Dismiss the open flags on a message',
      description: `Requires \`communities:moderate\` on the message's community and being a member of it; 403 otherwise. Resolves every open flag on the message as \`dismissed\` and leaves the message up. Emits \`discussion.message.flags.resolved\` when there was an open flag; with none, nothing changes and no event follows. Returns the message as \`getMessage\` reads it afterwards, which a moderator can read without being in the chat. 400 when the body is invalid. 404 when the message does not exist.`,
      params: MessageIdParam,
      body: ResolveMessageFlags,
      response: { 200: MessageDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await chats.resolveMessageFlags(req.params.messageId, req.body.resolution, actor);
      return container.queries.chats.getMessage(req.params.messageId, actor);
    },
  });
}
