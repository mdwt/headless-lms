import { describe, expect, it } from 'vitest';
import {
  ChatDetail,
  ChatListItem,
  ChatLiveEvent,
  ChatsPage,
  ChatsQuery,
  MessageDetail,
  MessageListItem,
  ResolveMessageFlags,
  SendMessage,
  StartDirectChat,
  StartGroupChat,
} from './chats.js';
import { SetMute, SetPostSubscription } from './discussion.js';

describe('chat schemas', () => {
  it('accepts only a dismissal when resolving message flags', () => {
    expect(ResolveMessageFlags.safeParse({ resolution: 'dismissed' }).success).toBe(true);
    expect(ResolveMessageFlags.safeParse({ resolution: 'deleted' }).success).toBe(false);
    expect(ResolveMessageFlags.safeParse({ resolution: 'locked' }).success).toBe(false);
  });

  const sarah = {
    id: 'ou_sarah',
    firstName: 'Sarah',
    lastName: null,
    displayName: null,
    headline: 'Learning Spanish',
    image: null,
    imageAssetId: null,
    imageUrl: null,
    team: false,
    roleName: null,
  };
  const chat = {
    id: 'cht_1',
    communityId: 'cmy_1',
    kind: 'direct',
    status: 'open',
    createdBy: 'ou_sarah',
    lockedAt: null,
    lockedBy: null,
    createdAt: '2026-11-05T09:00:00.000Z',
    updatedAt: '2026-11-05T09:00:00.000Z',
    participants: [sarah],
    request: false,
    lastReadMessageId: null,
    unread: 0,
    subscription: null,
    lastMessage: null,
  };
  const message = {
    id: 'msg_1',
    communityId: 'cmy_1',
    chatId: 'cht_1',
    orgUserId: 'ou_sarah',
    body: 'Hola',
    replyToId: null,
    clientId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-11-05T09:00:00.000Z',
    updatedAt: '2026-11-05T09:00:00.000Z',
    sender: sarah,
    attachments: [],
    reactions: {},
    viewerReaction: null,
    mentions: [],
    flags: null,
  };

  it('carries your mute as a subscription, or null', () => {
    const { subscription: _subscription, ...item } = chat;
    const parsed = ChatListItem.parse({
      ...item,
      subscription: { state: 'muted', mutedUntil: '2030-01-01T00:00:00Z' },
    });
    expect(parsed.subscription).toEqual({
      state: 'muted',
      mutedUntil: new Date('2030-01-01T00:00:00Z'),
    });
    expect(ChatListItem.parse(chat).subscription).toBeNull();
    expect(ChatListItem.safeParse(item).success).toBe(false);
    expect(ChatListItem.safeParse({ ...item, subscription: { state: 'muted' } }).success).toBe(
      false,
    );
  });

  it('has one shape for a chat: flat, with the participants and no field of another shape', () => {
    expect(ChatDetail).toBe(ChatListItem);
    expect(ChatListItem.parse(chat).participants).toEqual([sarah]);
    expect(
      ChatListItem.safeParse({ ...chat, participants: [{ ...sarah, headline: undefined }] })
        .success,
    ).toBe(false);
    for (const extra of [{ orgId: 'org-1' }, { participantIds: ['ou_sarah'] }, { chat }]) {
      expect(ChatListItem.safeParse({ ...chat, ...extra }).success).toBe(false);
    }
    const { request: _request, ...withoutRequest } = chat;
    expect(ChatListItem.safeParse(withoutRequest).success).toBe(false);
  });

  it('carries the caller’s totals on the page of chats', () => {
    const page = { rows: [chat], total: 1, page: 1, pageSize: 20 };
    expect(ChatsPage.parse({ ...page, unread: 3, requests: 1 })).toMatchObject({
      unread: 3,
      requests: 1,
    });
    expect(ChatsPage.safeParse(page).success).toBe(false);
    expect(ChatsPage.safeParse({ ...page, unread: -1, requests: 0 }).success).toBe(false);
  });

  it('has one shape for a message, with the viewer reaction always present', () => {
    expect(MessageDetail).toBe(MessageListItem);
    expect(MessageListItem.parse(message).viewerReaction).toBeNull();
    const { viewerReaction: _viewerReaction, ...without } = message;
    expect(MessageListItem.safeParse(without).success).toBe(false);
    expect(MessageListItem.safeParse({ ...message, orgId: 'org-1' }).success).toBe(false);
  });

  it('reads the requests filter as a boolean and the with filter as an id, and leaves them out when omitted', () => {
    expect(ChatsQuery.parse({ requests: 'true' })).toEqual({
      page: 1,
      pageSize: 20,
      requests: true,
    });
    expect(ChatsQuery.parse({ requests: 'false' }).requests).toBe(false);
    expect(ChatsQuery.parse({ with: 'ou_james' })).toEqual({
      page: 1,
      pageSize: 20,
      with: 'ou_james',
    });
    expect(ChatsQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(ChatsQuery.safeParse({ requests: 'maybe' }).success).toBe(false);
    expect(ChatsQuery.safeParse({ sort: 'updatedAt' }).success).toBe(false);
  });

  it('names the community of a new chat in the path, not the body', () => {
    expect(StartDirectChat.parse({ orgUserId: 'ou_james', body: null })).toEqual({
      orgUserId: 'ou_james',
      body: null,
      assetIds: [],
    });
    expect(
      StartDirectChat.safeParse({ communityId: 'cmy_1', orgUserId: 'ou_james', body: null })
        .success,
    ).toBe(false);
    expect(StartGroupChat.safeParse({ orgUserIds: ['ou_james'] }).success).toBe(false);
    expect(
      StartGroupChat.safeParse({ communityId: 'cmy_1', orgUserIds: ['ou_james', 'ou_emma'] })
        .success,
    ).toBe(false);
  });

  it('takes an optional UUID client id on send', () => {
    const clientId = '0f6c2a8e-3b1d-4c8e-9a51-6d2f0b7e4c13';
    expect(SendMessage.parse({ body: 'Hola', clientId }).clientId).toBe(clientId);
    expect(SendMessage.parse({ body: 'Hola' }).clientId).toBeUndefined();
    expect(SendMessage.safeParse({ body: 'Hola', clientId: 'msg-1' }).success).toBe(false);
  });

  it('discriminates live events by type', () => {
    expect(ChatLiveEvent.parse({ type: 'ready', heartbeatMs: 25000 })).toEqual({
      type: 'ready',
      heartbeatMs: 25000,
    });
    expect(
      ChatLiveEvent.parse({
        type: 'typing',
        chatId: 'cht_1',
        orgUserId: 'ou_1',
        until: '2026-11-05T09:00:05.000Z',
      }),
    ).toEqual({
      type: 'typing',
      chatId: 'cht_1',
      orgUserId: 'ou_1',
      until: new Date('2026-11-05T09:00:05.000Z'),
    });
    expect(ChatLiveEvent.safeParse({ type: 'closed', reason: 'other' }).success).toBe(false);
    expect(ChatLiveEvent.safeParse({ type: 'unknown' }).success).toBe(false);
  });

  it('carries the chat and the message of a live event in the shapes the reads return', () => {
    const updated = ChatLiveEvent.parse({ type: 'chat.updated', chatId: 'cht_1', chat });
    expect(updated).toEqual({
      type: 'chat.updated',
      chatId: 'cht_1',
      chat: ChatDetail.parse(chat),
    });
    expect(
      ChatLiveEvent.safeParse({
        type: 'chat.updated',
        chatId: 'cht_1',
        chat,
        participants: [sarah],
      }).success,
    ).toBe(false);
    for (const type of ['message.created', 'message.updated']) {
      expect(ChatLiveEvent.parse({ type, chatId: 'cht_1', message })).toEqual({
        type,
        chatId: 'cht_1',
        message: MessageDetail.parse(message),
      });
      const { viewerReaction: _viewerReaction, ...without } = message;
      expect(ChatLiveEvent.safeParse({ type, chatId: 'cht_1', message: without }).success).toBe(
        false,
      );
    }
  });
});

describe('subscription bodies', () => {
  it('mutes until changed when no time is given, and accepts an end time', () => {
    expect(SetMute.parse({ state: 'muted' })).toEqual({ state: 'muted' });
    expect(SetMute.parse({ state: 'muted', mutedUntil: null })).toEqual({
      state: 'muted',
      mutedUntil: null,
    });
    expect(SetMute.parse({ state: 'muted', mutedUntil: '2030-01-01T02:00:00+02:00' })).toEqual({
      state: 'muted',
      mutedUntil: new Date('2030-01-01T00:00:00Z'),
    });
    expect(SetMute.safeParse({ state: 'muted', mutedUntil: 'tomorrow' }).success).toBe(false);
  });

  it('takes an end time only with a mute, and following only on a post', () => {
    expect(SetMute.parse({ state: 'none' })).toEqual({ state: 'none' });
    expect(SetMute.safeParse({ state: 'none', mutedUntil: null }).success).toBe(false);
    expect(SetMute.safeParse({ state: 'following' }).success).toBe(false);
    expect(SetPostSubscription.parse({ state: 'following' })).toEqual({ state: 'following' });
    expect(
      SetPostSubscription.safeParse({ state: 'following', mutedUntil: '2030-01-01T00:00:00Z' })
        .success,
    ).toBe(false);
    expect(SetPostSubscription.safeParse({ state: 'subscribed' }).success).toBe(false);
  });
});
