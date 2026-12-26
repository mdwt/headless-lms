import { describe, expect, it } from 'vitest';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  UnavailableError,
} from '../shared/errors.js';
import type { Actor } from '../shared/actor.js';
import type { JsonValue, NewDomainEvent, PubSub } from '../shared/ports.js';
import type { DmSettings } from '../content/index.js';
import { actorWith } from '../organizations/index.js';
import type { MemberImageReader } from '../assets/index.js';
import { ChatServiceImpl } from './chats.js';
import { discussionEvents } from './events.js';
import type {
  AuthorPermissionReader,
  DiscussionRepository,
  DiscussionUnitOfWork,
  CommunityAccess,
  SendMessageInput,
} from './ports.js';
import type { ChatHub } from './live.js';
import type { Chat, ChatUser, Message, MessageFlag, Subscription } from '../types/index.js';
import { discussionRepository } from './testing.js';

function mentionStore() {
  const rows: { itemType: string; itemId: string; orgUserId: string; createdAt: Date }[] = [];
  const of = (itemType: string, itemId: string) =>
    rows.filter((row) => row.itemType === itemType && row.itemId === itemId);
  const repo = {
    async mentionsOfItem(_orgId, itemType, itemId) {
      return of(itemType, itemId).map((row) => row.orgUserId);
    },
    async syncMentions(_orgId, itemType, itemId, orgUserIds, at) {
      for (const row of of(itemType, itemId)) {
        if (!orgUserIds.includes(row.orgUserId)) {
          rows.splice(rows.indexOf(row), 1);
        }
      }
      const before = of(itemType, itemId).map((row) => row.orgUserId);
      const added = orgUserIds.filter((orgUserId) => !before.includes(orgUserId));
      rows.push(...added.map((orgUserId) => ({ itemType, itemId, orgUserId, createdAt: at })));
      return added;
    },
    async removeMentions(_orgId, itemType, itemId) {
      for (const row of of(itemType, itemId)) {
        rows.splice(rows.indexOf(row), 1);
      }
    },
  } satisfies Partial<DiscussionRepository>;
  return { rows, repo };
}

function subscriptionStore() {
  const rows: Subscription[] = [];
  const same = (row: Subscription, orgUserId: string, itemType: string, itemId: string) =>
    row.orgUserId === orgUserId && row.itemType === itemType && row.itemId === itemId;
  const repo = {
    async upsertSubscription(_orgId, subscription) {
      const index = rows.findIndex((row) =>
        same(row, subscription.orgUserId, subscription.itemType, subscription.itemId),
      );
      if (index >= 0) {
        rows[index] = {
          ...rows[index]!,
          state: subscription.state,
          mutedUntil: subscription.mutedUntil,
        };
        return;
      }
      rows.push({ ...subscription });
    },
    async removeSubscription(_orgId, orgUserId, itemType, itemId) {
      const index = rows.findIndex((row) => same(row, orgUserId, itemType, itemId));
      if (index >= 0) {
        rows.splice(index, 1);
      }
    },
    async subscriptionsForViewer(_orgId, orgUserId, itemType, itemIds) {
      return rows.filter(
        (row) =>
          row.orgUserId === orgUserId && row.itemType === itemType && itemIds.includes(row.itemId),
      );
    },
    async subscriptionsOfItem(_orgId, itemType, itemId) {
      return rows.filter((row) => row.itemType === itemType && row.itemId === itemId);
    },
    async followerIds(_orgId, postId) {
      return rows
        .filter(
          (row) => row.itemType === 'post' && row.itemId === postId && row.state === 'following',
        )
        .map((row) => row.orgUserId);
    },
    async mutedAmong(_orgId, itemType, itemId, orgUserIds, at) {
      return rows
        .filter(
          (row) =>
            row.itemType === itemType &&
            row.itemId === itemId &&
            row.state === 'muted' &&
            orgUserIds.includes(row.orgUserId) &&
            (row.mutedUntil === null || row.mutedUntil > at),
        )
        .map((row) => row.orgUserId);
    },
  } satisfies Partial<DiscussionRepository>;
  return { rows, repo };
}

const dmSettings: DmSettings = {
  enabled: true,
  memberToMember: true,
  memberToTeam: true,
  teamToAnyone: true,
  firstMessageIsRequest: true,
  groupChats: true,
  groupSize: 8,
};

const ORG = 'org-1';
const COMMUNITY = 'cmy_1';

const MODERATOR = { key: 'moderator', name: 'Moderator', team: true };
const ADMIN = { key: 'admin', name: 'Admin', team: true };

const member = actorWith({ id: 'ou_member', orgId: ORG });
const other = actorWith({ id: 'ou_other', orgId: ORG });
const third = actorWith({ id: 'ou_third', orgId: ORG });
const fourth = actorWith({ id: 'ou_fourth', orgId: ORG });
/** Moderates Autumn cohort (cmy_2) only: a plain member in Spring cohort. */
const moderator = actorWith({
  id: 'ou_mod',
  orgId: ORG,
  content: { cmy_2: ['communities:moderate'] },
  contentRoles: { cmy_2: MODERATOR },
});
/** Emma moderates Spring cohort (cmy_1) only, and holds nothing else. */
const emma = actorWith({
  id: 'ou_emma',
  orgId: ORG,
  content: { [COMMUNITY]: ['communities:moderate'] },
  contentRoles: { [COMMUNITY]: MODERATOR },
});
/** Holds the community permissions on the org: a member of every community. */
const staff = actorWith({
  id: 'ou_staff',
  orgId: ORG,
  org: ['communities:read', 'communities:moderate'],
  orgRole: ADMIN,
});
const outsider = actorWith({ id: 'ou_out', orgId: ORG });

const people = new Map<string, Actor>(
  [member, other, third, fourth, moderator, emma, staff, outsider].map((actor) => [
    actor.id,
    actor,
  ]),
);

function personOf(orgUserId: string): Actor {
  return people.get(orgUserId) ?? actorWith({ id: orgUserId, orgId: ORG });
}

const messageInput = (body: string): SendMessageInput => ({
  body,
  replyToId: null,
  assetIds: [],
});

function dataOf(event: NewDomainEvent): Record<string, unknown> {
  const data = event.data;
  if (data && typeof data === 'object') {
    return data as Record<string, unknown>;
  }
  return {};
}

function harness(options?: {
  settings?: Partial<DmSettings> | null;
  members?: string[];
  images?: MemberImageReader;
  pubsub?: PubSub;
  hub?: Pick<ChatHub, 'open'>;
}) {
  const chats: Chat[] = [];
  const users: ChatUser[] = [];
  const messages: Message[] = [];
  const attachments: { messageId: string; assetIds: string[] }[] = [];
  const blocks: { communityId: string; blocker: string; blocked: string }[] = [];
  const flags: MessageFlag[] = [];
  const reactions: { messageId: string; orgUserId: string; emoji: string }[] = [];
  const calls: NewDomainEvent[][] = [];
  const members = new Set(
    options?.members ?? [member.id, other.id, third.id, fourth.id, moderator.id, emma.id],
  );
  const settings = options?.settings === null ? null : { ...dmSettings, ...options?.settings };

  const pair = (a: string, b: string) => [a, b].sort().join(':');
  const queries = { isBlocked: 0, blockedWith: 0, anyBlockedAmong: 0 };
  const race: { missClientId: boolean; joinAfterRead: ChatUser | null } = {
    missClientId: false,
    joinAfterRead: null,
  };
  const subscriptions = subscriptionStore();
  const newest = (a: Message, b: Message) =>
    b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1);
  const after = (a: Message, b: Message) =>
    a.createdAt.getTime() > b.createdAt.getTime() ||
    (a.createdAt.getTime() === b.createdAt.getTime() && a.id > b.id);
  const repo = {
    async lockDirectPair() {},
    async findDirectChat(orgId, communityId, a, b) {
      const wanted = pair(a, b);
      const chat = chats.find((row) => {
        if (row.orgId !== orgId || row.communityId !== communityId || row.kind !== 'direct') {
          return false;
        }
        const ids = users.filter((user) => user.chatId === row.id).map((user) => user.orgUserId);
        return ids.length === 2 && pair(ids[0] ?? '', ids[1] ?? '') === wanted;
      });
      return chat ? { ...chat } : null;
    },
    async insertChat(_orgId, chat) {
      chats.push({ ...chat });
      return { ...chat };
    },
    async updateChat(orgId, id, patch, guard = {}) {
      const chat = chats.find((row) => row.orgId === orgId && row.id === id);
      if (
        !chat ||
        (guard.status !== undefined && chat.status !== guard.status) ||
        (guard.locked !== undefined && Boolean(chat.lockedAt) !== guard.locked)
      ) {
        return null;
      }
      Object.assign(chat, patch, { updatedAt: new Date() });
      return { ...chat };
    },
    async findChat(orgId, id) {
      const chat = chats.find((row) => row.orgId === orgId && row.id === id);
      return chat ? { ...chat } : null;
    },
    async chatParticipants(orgId, chatId) {
      const rows = users
        .filter((user) => user.orgId === orgId && user.chatId === chatId)
        .map((user) => ({ ...user }));
      if (race.joinAfterRead && !tx.open) {
        users.push(race.joinAfterRead);
        race.joinAfterRead = null;
      }
      return rows;
    },
    async activeChatParticipants(orgId, chatId) {
      return users
        .filter((user) => user.orgId === orgId && user.chatId === chatId && !user.leftAt)
        .map((user) => user.orgUserId)
        .sort();
    },
    async findMessageByClientId(orgId, chatId, orgUserId, clientId) {
      if (race.missClientId) {
        race.missClientId = false;
        return null;
      }
      const message = messages.find(
        (row) =>
          row.orgId === orgId &&
          row.chatId === chatId &&
          row.orgUserId === orgUserId &&
          row.clientId === clientId,
      );
      return message ? { ...message } : null;
    },
    async joinChat(_orgId, user) {
      const existing = users.find(
        (row) => row.chatId === user.chatId && row.orgUserId === user.orgUserId,
      );
      if (existing) {
        existing.leftAt = null;
        return;
      }
      users.push({ ...user });
    },
    async markLeftChat(orgId, chatId, orgUserId, leftAt) {
      const user = users.find(
        (row) => row.orgId === orgId && row.chatId === chatId && row.orgUserId === orgUserId,
      );
      if (!user || user.leftAt !== null) {
        return false;
      }
      user.leftAt = leftAt;
      return true;
    },
    async setChatRead(orgId, chatId, orgUserId, messageId) {
      const user = users.find(
        (row) => row.orgId === orgId && row.chatId === chatId && row.orgUserId === orgUserId,
      );
      const target = messages.find((row) => row.id === messageId);
      const current = messages.find((row) => row.id === user?.lastReadMessageId);
      if (!user || !target || (current && !after(target, current))) {
        return false;
      }
      user.lastReadMessageId = messageId;
      return true;
    },
    async chatUnreadFor(orgId, chatId, orgUserId) {
      const marker = users.find(
        (row) => row.orgId === orgId && row.chatId === chatId && row.orgUserId === orgUserId,
      )?.lastReadMessageId;
      const readAt = messages.find((row) => row.id === marker)?.createdAt.getTime() ?? -Infinity;
      const unread = messages
        .filter(
          (row) =>
            row.chatId === chatId &&
            row.orgUserId !== orgUserId &&
            row.deletedAt === null &&
            row.createdAt.getTime() > readAt,
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
      const latest = unread[0];
      return {
        count: unread.length,
        latest: latest
          ? { messageId: latest.id, senderOrgUserId: latest.orgUserId, body: latest.body }
          : null,
      };
    },
    async insertMessage(_orgId, message) {
      if (
        message.clientId !== null &&
        messages.some(
          (row) =>
            row.chatId === message.chatId &&
            row.orgUserId === message.orgUserId &&
            row.clientId === message.clientId,
        )
      ) {
        throw new ConflictError('A message with this client id already exists');
      }
      messages.push({ ...message });
      return { ...message };
    },
    async updateMessage(orgId, id, patch, guard = {}) {
      const message = messages.find((row) => row.orgId === orgId && row.id === id);
      if (
        !message ||
        (guard.deleted !== undefined && Boolean(message.deletedAt) !== guard.deleted) ||
        (guard.bodyOtherThan !== undefined && message.body === guard.bodyOtherThan)
      ) {
        return null;
      }
      Object.assign(message, patch, { updatedAt: new Date() });
      return { ...message };
    },
    async findMessage(orgId, id) {
      const message = messages.find((row) => row.orgId === orgId && row.id === id);
      return message ? { ...message } : null;
    },
    async latestMessageBody(orgId, chatId) {
      const [latest] = messages
        .filter((row) => row.orgId === orgId && row.chatId === chatId)
        .sort(newest);
      return latest?.body ?? null;
    },
    async messageHasAttachments(_orgId, messageId) {
      return attachments.some((row) => row.messageId === messageId && row.assetIds.length > 0);
    },
    async detachUnlessFlagged(_orgId, messageId) {
      if (!flags.some((flag) => flag.messageId === messageId)) {
        attachments.splice(
          0,
          attachments.length,
          ...attachments.filter((row) => row.messageId !== messageId),
        );
      }
    },
    async attachToMessage(_orgId, _communityId, messageId, assetIds) {
      attachments.push({ messageId, assetIds: [...assetIds] });
    },
    async blockedWith(_orgId, communityId, orgUserId, otherIds) {
      queries.blockedWith += 1;
      return otherIds.filter((other) =>
        blocks.some(
          (row) =>
            row.communityId === communityId &&
            ((row.blocker === orgUserId && row.blocked === other) ||
              (row.blocker === other && row.blocked === orgUserId)),
        ),
      );
    },
    async setMessageReaction(_orgId, _communityId, messageId, orgUserId, emoji) {
      const index = reactions.findIndex(
        (row) => row.messageId === messageId && row.orgUserId === orgUserId,
      );
      const before = index >= 0 ? reactions[index]!.emoji : null;
      if (index >= 0) {
        reactions.splice(index, 1);
      }
      if (emoji !== null) {
        reactions.push({ messageId, orgUserId, emoji });
      }
      return { inserted: index < 0 && emoji !== null, changed: before !== emoji };
    },
    async messageReactionsOf(_orgId, messageIds, viewerId) {
      const byMessage: Record<
        string,
        { reactions: Record<string, number>; viewerReaction?: string }
      > = {};
      for (const row of reactions) {
        if (!messageIds.includes(row.messageId)) {
          continue;
        }
        const entry = (byMessage[row.messageId] ??= { reactions: {} });
        entry.reactions[row.emoji] = (entry.reactions[row.emoji] ?? 0) + 1;
        if (row.orgUserId === viewerId) {
          entry.viewerReaction = row.emoji;
        }
      }
      return byMessage;
    },
    async blockMember(_orgId, communityId, blocker, blocked) {
      if (
        !blocks.some(
          (row) =>
            row.communityId === communityId && row.blocker === blocker && row.blocked === blocked,
        )
      ) {
        blocks.push({ communityId, blocker, blocked });
        return true;
      }
      return false;
    },
    async unblockMember(_orgId, communityId, blocker, blocked) {
      const index = blocks.findIndex(
        (row) =>
          row.communityId === communityId && row.blocker === blocker && row.blocked === blocked,
      );
      if (index < 0) {
        return false;
      }
      blocks.splice(index, 1);
      return true;
    },
    async isBlocked(_orgId, communityId, a, b) {
      queries.isBlocked += 1;
      return blocks.some(
        (row) =>
          row.communityId === communityId &&
          ((row.blocker === a && row.blocked === b) || (row.blocker === b && row.blocked === a)),
      );
    },
    async anyBlockedAmong(_orgId, communityId, orgUserIds) {
      queries.anyBlockedAmong += 1;
      return blocks.some(
        (row) =>
          row.communityId === communityId &&
          orgUserIds.includes(row.blocker) &&
          orgUserIds.includes(row.blocked),
      );
    },
    async findOpenMessageFlag(orgId, messageId, orgUserId) {
      const flag = flags.find(
        (row) =>
          row.orgId === orgId &&
          row.messageId === messageId &&
          row.orgUserId === orgUserId &&
          !row.resolvedAt,
      );
      return flag ? { ...flag } : null;
    },
    async chatSummaries(orgId, chatIds) {
      return chats
        .filter((chat) => chat.orgId === orgId && chatIds.includes(chat.id))
        .map((chat) => ({
          chat: { ...chat },
          participantIds: users
            .filter((user) => user.chatId === chat.id && user.leftAt === null)
            .map((user) => user.orgUserId)
            .sort(),
        }));
    },
    async insertMessageFlag(_orgId, flag) {
      if (
        flags.some(
          (row) =>
            row.messageId === flag.messageId && row.orgUserId === flag.orgUserId && !row.resolvedAt,
        )
      ) {
        return null;
      }
      flags.push({ ...flag });
      return { ...flag };
    },
    async resolveMessageFlags(orgId, messageId, resolved) {
      let count = 0;
      for (const flag of flags) {
        if (flag.orgId === orgId && flag.messageId === messageId && !flag.resolvedAt) {
          flag.resolvedAt = resolved.resolvedAt;
          flag.resolvedBy = resolved.resolvedBy;
          flag.resolution = resolved.resolution;
          count += 1;
        }
      }
      return count;
    },
    async resolveOpenFlagsForChat(orgId, chatId, resolved) {
      const ids = new Set(
        messages.filter((row) => row.orgId === orgId && row.chatId === chatId).map((row) => row.id),
      );
      for (const flag of flags) {
        if (flag.orgId === orgId && ids.has(flag.messageId) && !flag.resolvedAt) {
          flag.resolvedAt = resolved.resolvedAt;
          flag.resolvedBy = resolved.resolvedBy;
          flag.resolution = resolved.resolution;
        }
      }
    },
  } satisfies Partial<DiscussionRepository>;

  const opens = (actor: Actor, communityId: string) =>
    members.has(actor.id) || actor.permissions.has('communities:read', communityId);
  const access: CommunityAccess = {
    async isCommunityMember(communityId, actor) {
      return opens(actor, communityId);
    },
    async canOpenSpace() {
      return true;
    },
    async canOpen() {
      return true;
    },
    async openSpaceIds() {
      return [];
    },
    async communityMembersAmong(_orgId, communityId, orgUserIds) {
      return orgUserIds.filter((id) => opens(personOf(id), communityId));
    },
    async spaceOpenersAmong(_orgId, _spaceId, orgUserIds) {
      return orgUserIds;
    },
  };

  const authors: AuthorPermissionReader = {
    async permissionsOfMany(_orgId, orgUserIds) {
      return new Map(orgUserIds.map((id) => [id, personOf(id).permissions]));
    },
    async actorFor(_orgId, orgUserId) {
      return people.get(orgUserId) ?? null;
    },
    systemActor(orgId) {
      return actorWith({ owner: true, id: 'system', orgId });
    },
  };

  const mentions = mentionStore();
  const discussion = discussionRepository(repo, mentions.repo, subscriptions.repo);
  const tx = { open: false };
  const escapes: string[] = [];
  const uow: DiscussionUnitOfWork = {
    run: async (fn) => {
      tx.open = true;
      try {
        return await fn({
          discussion,
          outbox: {
            async append(events: NewDomainEvent[]) {
              calls.push(events);
            },
          },
        });
      } finally {
        tx.open = false;
      }
    },
  };
  const outsideTx = <T extends object>(name: string, port: T): T =>
    new Proxy(port, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver) as unknown;
        if (typeof value !== 'function') {
          return value;
        }
        return (...args: unknown[]) => {
          if (tx.open) {
            escapes.push(`${name}.${String(key)}`);
          }
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });

  const svc = new ChatServiceImpl({
    repo: discussion,
    access: outsideTx('access', access),
    content: {
      async getDmSettings(_orgId, communityId) {
        if (settings === null) {
          return null;
        }
        if (communityId !== COMMUNITY && communityId !== 'cmy_2') {
          return null;
        }
        return settings;
      },
    },
    authors: outsideTx('authors', authors),
    images: outsideTx('images', options?.images ?? { ownsImage: async () => true }),
    uow,
    ...(options?.pubsub && { pubsub: options.pubsub }),
    hub: () => options?.hub ?? null,
  });

  return {
    svc,
    escapes,
    race,
    subscriptions,
    mentions,
    chats,
    messages,
    attachments,
    flags,
    users,
    calls,
    queries,
    block(communityId: string, blocker: string, blocked: string) {
      blocks.push({ communityId, blocker, blocked });
    },
    dropMember(id: string) {
      members.delete(id);
    },
  };
}

describe('chats', () => {
  it('reads other services before the transaction, never while it holds a connection', async () => {
    const { svc, escapes } = harness();
    const chat = await svc.startDirect(
      { communityId: COMMUNITY, orgUserId: other.id, body: 'Hello', assetIds: ['ast_1'] },
      member,
    );
    await svc.startDirect(
      { communityId: COMMUNITY, orgUserId: member.id, body: 'Again', assetIds: ['ast_2'] },
      other,
    );
    await svc.send(
      chat.id,
      { body: 'Third', replyToId: null, assetIds: ['ast_3'], clientId: undefined },
      member,
    );
    expect(escapes).toEqual([]);
  });

  it('refuses a send when someone joined between its early reads and its transaction', async () => {
    const h = harness();
    const chat = await h.svc.startGroup(
      { communityId: COMMUNITY, orgUserIds: [other.id, third.id] },
      member,
    );
    const row = h.users.find((user) => user.chatId === chat.id && user.orgUserId === other.id)!;
    h.race.joinAfterRead = { ...row, orgUserId: fourth.id };
    await expect(
      h.svc.send(
        chat.id,
        { body: 'Hi', replyToId: null, assetIds: [], clientId: undefined },
        member,
      ),
    ).rejects.toThrow('This chat changed while you were sending; send again');
    expect(h.messages.filter((message) => message.chatId === chat.id)).toEqual([]);
  });

  it('starts a direct chat as a request with its message and records the chat once', async () => {
    const { svc, calls } = harness();
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'Hello',
        assetIds: [],
      },
      member,
    );
    expect(chat.status).toBe('pending');
    expect(chat.kind).toBe('direct');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.map((event) => event.type)).toEqual([
      'discussion.chat.created',
      'discussion.message.sent',
    ]);
    expect(calls[0]?.[0]?.metadata).toEqual({ actorId: member.id });
    expect(calls[0]?.[1]?.metadata).toEqual({ actorId: member.id, chatStatus: 'pending' });
    expect(dataOf(calls[0]![0]!).participantIds).toEqual([member.id, other.id].sort());
  });

  it('refuses a message request started without a message', async () => {
    const { svc, calls, chats } = harness();
    await expect(
      svc.startDirect(
        {
          communityId: COMMUNITY,
          orgUserId: other.id,
          body: null,
          assetIds: [],
        },
        member,
      ),
    ).rejects.toThrow('A message request needs a message');
    expect(chats).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it('sends the first message in the same transaction as the new chat', async () => {
    const { svc, calls, attachments } = harness();
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'Hello',
        assetIds: ['ast_1'],
      },
      member,
    );
    expect(calls[0]?.map((event) => event.type)).toEqual([
      'discussion.chat.created',
      'discussion.message.sent',
    ]);
    expect(dataOf(calls[0]![1]!).chatId).toBe(chat.id);
    expect(dataOf(calls[0]![1]!).communityId).toBe(COMMUNITY);
    expect(attachments).toEqual([{ messageId: dataOf(calls[0]![1]!).id, assetIds: ['ast_1'] }]);
  });

  it('refuses an attachment the sender did not upload', async () => {
    const { svc, attachments } = harness({
      settings: { firstMessageIsRequest: false },
      images: { ownsImage: async () => false },
    });
    await expect(
      svc.startDirect(
        {
          communityId: COMMUNITY,
          orgUserId: other.id,
          body: 'Hello',
          assetIds: ['ast_paid'],
        },
        member,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'Hello',
        assetIds: [],
      },
      member,
    );
    await expect(
      svc.send(chat.id, { body: 'File', replyToId: null, assetIds: ['ast_paid'] }, member),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(attachments).toEqual([]);
  });

  it('returns the existing direct chat and writes a new body into it', async () => {
    const { svc, calls, messages } = harness();
    const input = { communityId: COMMUNITY, orgUserId: other.id, body: 'Again', assetIds: [] };
    const first = await svc.startDirect(input, member);
    const quiet = await svc.startDirect({ ...input, body: null }, member);
    expect(quiet.id).toBe(first.id);
    expect(calls).toHaveLength(1);
    const second = await svc.startDirect({ ...input, orgUserId: member.id }, other);
    expect(second.id).toBe(first.id);
    expect(calls[1]?.map((event) => event.type)).toEqual([
      'discussion.chat.updated',
      'discussion.message.sent',
    ]);
    expect(
      messages.some((message) => message.orgUserId === other.id && message.body === 'Again'),
    ).toBe(true);
    const elsewhere = await svc.startDirect({ ...input, communityId: 'cmy_2' }, member);
    expect(elsewhere.id).not.toBe(first.id);
  });

  it('opens a direct chat when the first message is not a request', async () => {
    const { svc } = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: null,
        assetIds: [],
      },
      member,
    );
    expect(chat.status).toBe('open');
  });

  it('refuses a direct chat the settings or the membership do not allow', async () => {
    const { svc } = harness();
    await expect(
      svc.startDirect(
        {
          communityId: COMMUNITY,
          orgUserId: member.id,
          body: null,
          assetIds: [],
        },
        member,
      ),
    ).rejects.toBeInstanceOf(InvalidInputError);
    await expect(
      svc.startDirect(
        {
          communityId: COMMUNITY,
          orgUserId: other.id,
          body: null,
          assetIds: [],
        },
        outsider,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      svc.startDirect(
        {
          communityId: 'cmy_missing',
          orgUserId: other.id,
          body: null,
          assetIds: [],
        },
        member,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    const off = harness({ settings: null });
    await expect(
      off.svc.startDirect(
        {
          communityId: COMMUNITY,
          orgUserId: other.id,
          body: null,
          assetIds: [],
        },
        member,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    const closed = harness({ settings: { memberToMember: false } });
    await expect(
      closed.svc.startDirect(
        {
          communityId: COMMUNITY,
          orgUserId: other.id,
          body: null,
          assetIds: [],
        },
        member,
      ),
    ).rejects.toThrow('You cannot message this person');
    const disabled = harness({ settings: { enabled: false } });
    await expect(
      disabled.svc.startDirect(
        {
          communityId: COMMUNITY,
          orgUserId: member.id,
          body: null,
          assetIds: [],
        },
        staff,
      ),
    ).rejects.toThrow('Direct messages are off');
  });

  it('starts a group chat open and addresses each added person', async () => {
    const { svc, calls } = harness();
    const chat = await svc.startGroup(
      {
        communityId: COMMUNITY,
        orgUserIds: [other.id, third.id, member.id],
      },
      member,
    );
    expect(chat.kind).toBe('group');
    expect(chat.status).toBe('open');
    expect(calls[0]?.map((event) => event.type)).toEqual([
      'discussion.chat.created',
      'discussion.chat.participant.added',
      'discussion.chat.participant.added',
    ]);
    expect(calls[0]?.slice(1).map((event) => dataOf(event).orgUserId)).toEqual(
      [other.id, third.id].sort(),
    );
    await expect(
      svc.startGroup({ communityId: COMMUNITY, orgUserIds: [other.id] }, member),
    ).rejects.toThrow('A group chat needs three people');
    const small = harness({ settings: { groupSize: 2 } });
    await expect(
      small.svc.startGroup(
        {
          communityId: COMMUNITY,
          orgUserIds: [other.id, third.id],
        },
        member,
      ),
    ).rejects.toThrow('This group is full');
    const noGroups = harness({ settings: { groupChats: false } });
    await expect(
      noGroups.svc.startGroup(
        {
          communityId: COMMUNITY,
          orgUserIds: [other.id, third.id],
        },
        member,
      ),
    ).rejects.toThrow('Group chats are off');
  });

  it('refuses every creator send while a request is pending and opens it on a reply', async () => {
    const { svc, calls, chats } = harness();
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'First',
        assetIds: [],
      },
      member,
    );
    await expect(svc.accept(chat.id, member)).rejects.toThrow('You cannot accept this request');
    const before = calls.length;
    await expect(svc.send(chat.id, messageInput('No'), member)).rejects.toThrow(
      'You cannot send in this chat',
    );
    await expect(
      svc.startDirect(
        {
          communityId: COMMUNITY,
          orgUserId: other.id,
          body: 'Again',
          assetIds: [],
        },
        member,
      ),
    ).rejects.toThrow('You cannot send in this chat');
    expect(calls).toHaveLength(before);
    expect(chats.find((row) => row.id === chat.id)?.status).toBe('pending');
    const sent = await svc.send(chat.id, messageInput('Hello'), other);
    expect(sent.communityId).toBe(COMMUNITY);
    expect(chats.find((row) => row.id === chat.id)?.status).toBe('open');
    expect(calls.at(-1)?.map((event) => event.type)).toEqual([
      'discussion.chat.updated',
      'discussion.message.sent',
    ]);
    expect(calls.at(-1)?.[0]?.metadata).toEqual({ actorId: other.id, previousStatus: 'pending' });
    expect(calls.at(-1)?.[1]?.metadata).toEqual({ actorId: other.id, chatStatus: 'open' });
    await expect(svc.accept(chat.id, other)).rejects.toThrow('This chat is not a request');
    await svc.send(chat.id, messageInput('Hi'), member);
  });

  it('closes a declined request so its sender cannot send another', async () => {
    const { svc, calls, chats } = harness();
    const input = { communityId: COMMUNITY, orgUserId: other.id, body: 'First', assetIds: [] };
    const chat = await svc.startDirect(input, member);
    await expect(svc.decline(chat.id, member)).rejects.toThrow('You cannot decline this request');
    const declined = await svc.decline(chat.id, other);
    expect(declined.status).toBe('closed');
    expect(chats.find((row) => row.id === chat.id)?.status).toBe('closed');
    expect(calls.at(-1)?.map((event) => event.type)).toEqual(['discussion.chat.updated']);
    expect(dataOf(calls.at(-1)![0]!)).toMatchObject({ id: chat.id, status: 'closed' });
    expect(calls.at(-1)?.[0]?.metadata).toEqual({ actorId: other.id, previousStatus: 'pending' });
    const before = calls.length;
    await expect(svc.startDirect(input, member)).rejects.toThrow('You cannot send in this chat');
    await expect(svc.send(chat.id, messageInput('Please'), member)).rejects.toThrow(
      'You cannot send in this chat',
    );
    expect(await svc.startDirect({ ...input, body: null }, member)).toMatchObject({
      id: chat.id,
      status: 'closed',
    });
    expect(calls).toHaveLength(before);
    await expect(svc.decline(chat.id, other)).rejects.toThrow('This chat is not a request');
    await expect(svc.accept(chat.id, other)).rejects.toThrow('This chat is not a request');
  });

  it('blocks a direct chat in this community without telling the blocked person', async () => {
    const { svc, calls, chats } = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: null,
        assetIds: [],
      },
      member,
    );
    const elsewhere = await svc.startDirect(
      {
        communityId: 'cmy_2',
        orgUserId: other.id,
        body: null,
        assetIds: [],
      },
      member,
    );
    const before = calls.length;
    await svc.block(COMMUNITY, other.id, member);
    await svc.block(COMMUNITY, other.id, member);
    expect(calls.slice(before).flat()).toEqual([
      expect.objectContaining({
        type: 'discussion.member.blocked',
        data: { communityId: COMMUNITY, orgUserId: member.id, blockedOrgUserId: other.id },
        metadata: { actorId: member.id },
      }),
    ]);
    expect(discussionEvents.memberBlocked.publicData).toBeUndefined();
    expect(chats.find((row) => row.id === chat.id)?.status).toBe('open');
    await expect(svc.send(chat.id, messageInput('Hey'), other)).rejects.toThrow(
      'You cannot send in this chat',
    );
    await expect(
      svc.startDirect(
        {
          communityId: COMMUNITY,
          orgUserId: member.id,
          body: 'Hey',
          assetIds: [],
        },
        other,
      ),
    ).rejects.toThrow('You cannot send in this chat');
    await expect(svc.send(chat.id, messageInput('Hey'), member)).rejects.toThrow(
      'You cannot send in this chat',
    );
    await svc.send(elsewhere.id, messageInput('Still here'), member);
    const unblocking = calls.length;
    await svc.unblock(COMMUNITY, other.id, member);
    await svc.unblock(COMMUNITY, other.id, member);
    expect(calls.slice(unblocking).flat()).toEqual([
      expect.objectContaining({
        type: 'discussion.member.unblocked',
        data: { communityId: COMMUNITY, orgUserId: member.id, blockedOrgUserId: other.id },
        metadata: { actorId: member.id },
      }),
    ]);
    expect(discussionEvents.memberUnblocked.publicData).toBeUndefined();
    await svc.send(chat.id, messageInput('Back'), member);
  });

  it('refuses a blocked person a new chat with the ordinary refusal', async () => {
    const { svc } = harness({ settings: { firstMessageIsRequest: false } });
    await svc.block(COMMUNITY, other.id, member);
    await expect(
      svc.startDirect(
        {
          communityId: COMMUNITY,
          orgUserId: member.id,
          body: 'Hello',
          assetIds: [],
        },
        other,
      ),
    ).rejects.toThrow('You cannot message this person');
    await expect(
      svc.startGroup({ communityId: COMMUNITY, orgUserIds: [member.id, third.id] }, other),
    ).rejects.toThrow('You cannot message this person');
  });

  it('keeps a locked direct chat locked when the block is lifted', async () => {
    const { svc } = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: null,
        assetIds: [],
      },
      member,
    );
    await svc.lock(chat.id, staff);
    await svc.block(COMMUNITY, other.id, member);
    await svc.unblock(COMMUNITY, other.id, member);
    await expect(svc.send(chat.id, messageInput('No'), member)).rejects.toThrow(
      'This chat is locked',
    );
    await svc.unlock(chat.id, staff);
    await svc.send(chat.id, messageInput('Yes'), member);
  });

  it('stops only the blocked pair from sending in a group', async () => {
    const { svc, chats } = harness();
    const chat = await svc.startGroup(
      {
        communityId: COMMUNITY,
        orgUserIds: [other.id, third.id],
      },
      member,
    );
    await svc.block(COMMUNITY, other.id, member);
    expect(chats.find((row) => row.id === chat.id)?.status).toBe('open');
    await expect(svc.send(chat.id, messageInput('No'), member)).rejects.toThrow(
      'You cannot send in this chat',
    );
    await svc.send(chat.id, messageInput('Yes'), third);
  });

  it('records a leave and an added person on their own events', async () => {
    const { svc, calls } = harness();
    const chat = await svc.startGroup(
      {
        communityId: COMMUNITY,
        orgUserIds: [other.id, third.id],
      },
      member,
    );
    const left = await svc.leave(chat.id, third);
    expect(left.id).toBe(chat.id);
    expect(dataOf(calls.at(-1)![0]!).participantIds).toEqual([member.id, other.id].sort());
    await expect(svc.send(chat.id, messageInput('Gone'), third)).rejects.toThrow(
      'You are not in this chat',
    );
    await svc.addParticipant(chat.id, fourth.id, member);
    expect(calls.at(-1)?.map((event) => event.type)).toEqual(['discussion.chat.participant.added']);
    expect(dataOf(calls.at(-1)![0]!).addedBy).toBe(member.id);
    await svc.leave(chat.id, fourth);
    await svc.addParticipant(chat.id, fourth.id, member);
    expect(calls.at(-1)?.map((event) => event.type)).toEqual(['discussion.chat.participant.added']);
    await expect(svc.addParticipant(chat.id, other.id, member)).rejects.toThrow(
      'That person is already in this chat',
    );
  });

  it('lets staff lock a chat and dismiss the flags on a message', async () => {
    const { svc, calls, flags } = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'Hello',
        assetIds: [],
      },
      member,
    );
    await expect(svc.lock(chat.id, member)).rejects.toThrow('You need communities:moderate');
    await expect(svc.lock(chat.id, moderator)).rejects.toThrow('You need communities:moderate');
    await svc.lock(chat.id, staff);
    await expect(svc.unlock(chat.id, moderator)).rejects.toThrow('You need communities:moderate');
    await svc.unlock(chat.id, staff);
    await svc.lock(chat.id, staff);
    await expect(svc.send(chat.id, messageInput('Later'), member)).rejects.toThrow(
      'This chat is locked',
    );
    const messageId = String(dataOf(calls[0]![1]!).id);
    await svc.flagMessage(messageId, 'spam', other);
    expect(calls.at(-1)?.map((event) => event.type)).toEqual(['discussion.message.reported']);
    const resolving = calls.length;
    await svc.resolveMessageFlags(messageId, 'dismissed', staff);
    expect(flags[0]?.resolution).toBe('dismissed');
    expect(calls.slice(resolving).flat()).toEqual([
      expect.objectContaining({
        type: 'discussion.message.flags.resolved',
        data: {
          messageId,
          chatId: chat.id,
          communityId: COMMUNITY,
          resolution: 'dismissed',
          resolvedBy: staff.id,
          resolvedAt: flags[0]?.resolvedAt,
        },
        metadata: { actorId: staff.id },
      }),
    ]);
    await svc.resolveMessageFlags(messageId, 'dismissed', staff);
    expect(calls).toHaveLength(resolving + 1);
    await expect(svc.resolveMessageFlags(messageId, 'dismissed', member)).rejects.toThrow(
      'You need communities:moderate',
    );
    await expect(svc.resolveMessageFlags(messageId, 'dismissed', moderator)).rejects.toThrow(
      'You need communities:moderate',
    );
  });

  it('locks, unlocks, edits, deletes and leaves once when the same command runs twice at the same time', async () => {
    const { svc, calls } = harness();
    const chat = await svc.startGroup(
      { communityId: COMMUNITY, orgUserIds: [other.id, third.id] },
      member,
    );
    const sent = await svc.send(chat.id, messageInput('Look'), other);
    const before = calls.length;
    await Promise.all([svc.lock(chat.id, staff), svc.lock(chat.id, staff)]);
    await Promise.all([svc.unlock(chat.id, staff), svc.unlock(chat.id, staff)]);
    const edits = await Promise.all([
      svc.editMessage(sent.id, 'Look here', other),
      svc.editMessage(sent.id, 'Look here', other),
    ]);
    expect(edits.map((message) => message.body)).toEqual(['Look here', 'Look here']);
    const deletes = await Promise.allSettled([
      svc.deleteMessage(sent.id, other),
      svc.deleteMessage(sent.id, staff),
    ]);
    expect(deletes.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const leaves = await Promise.allSettled([svc.leave(chat.id, third), svc.leave(chat.id, third)]);
    expect(leaves.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(
      calls
        .slice(before)
        .flat()
        .map((event) => event.type),
    ).toEqual([
      'discussion.chat.updated',
      'discussion.chat.updated',
      'discussion.message.updated',
      'discussion.message.deleted',
      'discussion.chat.updated',
    ]);
  });

  it('accepts a message request once when the recipient accepts it twice at the same time', async () => {
    const { svc, calls } = harness({ settings: { firstMessageIsRequest: true } });
    const chat = await svc.startDirect(
      { communityId: COMMUNITY, orgUserId: other.id, body: 'Hello', assetIds: [] },
      member,
    );
    const before = calls.length;
    const accepts = await Promise.allSettled([
      svc.accept(chat.id, other),
      svc.accept(chat.id, other),
    ]);
    expect(accepts.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(
      calls
        .slice(before)
        .flat()
        .map((event) => event.type),
    ).toEqual(['discussion.chat.updated']);
    expect(calls.slice(before).flat()[0]?.metadata).toEqual({
      actorId: other.id,
      previousStatus: 'pending',
    });
  });

  it('returns the stored message from send, edit and delete', async () => {
    const { svc, attachments } = harness();
    const chat = await svc.startGroup(
      {
        communityId: COMMUNITY,
        orgUserIds: [other.id, staff.id],
      },
      member,
    );
    const sent = await svc.send(
      chat.id,
      {
        body: 'Look',
        replyToId: null,
        assetIds: ['asset_2', 'asset_1'],
      },
      other,
    );
    expect(sent).toMatchObject({
      chatId: chat.id,
      communityId: COMMUNITY,
      orgUserId: other.id,
      body: 'Look',
      editedAt: null,
      deletedAt: null,
    });
    expect(attachments).toEqual([{ messageId: sent.id, assetIds: ['asset_2', 'asset_1'] }]);
    const same = await svc.editMessage(sent.id, 'Look', other);
    expect(same).toMatchObject({ id: sent.id, body: 'Look', editedAt: null });
    const edited = await svc.editMessage(sent.id, 'Look here', other);
    expect(edited).toMatchObject({ id: sent.id, body: 'Look here' });
    expect(edited.editedAt).toBeInstanceOf(Date);
    const removedByAuthor = await svc.deleteMessage(sent.id, other);
    expect(removedByAuthor).toMatchObject({ id: sent.id, body: 'Look here' });
    expect(removedByAuthor.deletedAt).toBeInstanceOf(Date);
    const kept = await svc.send(chat.id, messageInput('Again'), other);
    const removedByStaff = await svc.deleteMessage(kept.id, staff);
    expect(removedByStaff).toMatchObject({ id: kept.id, body: 'Again' });
    expect(removedByStaff.deletedAt).toBeInstanceOf(Date);
  });

  it('deletes a message for the author or staff and resolves its flags as deleted', async () => {
    const { svc, flags } = harness();
    const chat = await svc.startGroup(
      {
        communityId: COMMUNITY,
        orgUserIds: [other.id, staff.id],
      },
      member,
    );
    const sent = await svc.send(chat.id, messageInput('Secret'), member);
    await expect(svc.deleteMessage(sent.id, other)).rejects.toThrow(
      'You cannot delete this message',
    );
    await expect(svc.editMessage(sent.id, 'No', other)).rejects.toThrow(
      'You can change only your own message',
    );
    const edited = await svc.editMessage(sent.id, 'Edited', member);
    expect(edited.body).toBe('Edited');
    await svc.flagMessage(sent.id, 'spam', other);
    const removed = await svc.deleteMessage(sent.id, staff);
    expect(removed.deletedAt).toBeInstanceOf(Date);
    expect(flags[0]).toMatchObject({ resolution: 'deleted', resolvedBy: staff.id });
    await expect(svc.deleteMessage(sent.id, staff)).rejects.toThrow('This message was deleted');
  });

  it('lets go of the files of a deleted message, and keeps those of a flagged one', async () => {
    const { svc, attachments } = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await svc.startDirect(
      { communityId: COMMUNITY, orgUserId: other.id, body: null, assetIds: [] },
      member,
    );
    const plain = await svc.send(
      chat.id,
      { ...messageInput('Photo'), assetIds: ['ast_1'] },
      member,
    );
    const flagged = await svc.send(
      chat.id,
      { ...messageInput('Spam'), assetIds: ['ast_2'] },
      member,
    );
    await svc.flagMessage(flagged.id, 'spam', other);
    await svc.deleteMessage(plain.id, member);
    await svc.deleteMessage(flagged.id, member);
    expect(attachments).toEqual([{ messageId: flagged.id, assetIds: ['ast_2'] }]);
  });

  it('rejoins a direct chat the member left and delivers the new body', async () => {
    const { svc, messages, calls } = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: null,
        assetIds: [],
      },
      member,
    );
    await svc.leave(chat.id, member);
    await expect(svc.send(chat.id, messageInput('No'), member)).rejects.toThrow(
      'You are not in this chat',
    );
    const again = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'Back',
        assetIds: [],
      },
      member,
    );
    expect(again.id).toBe(chat.id);
    expect(messages.some((message) => message.body === 'Back')).toBe(true);
    expect(calls.at(-1)?.map((event) => event.type)).toEqual([
      'discussion.chat.updated',
      'discussion.message.sent',
    ]);
    expect(dataOf(calls.at(-1)![0]!).participantIds).toEqual([member.id, other.id].sort());
  });

  it('refuses a chat once the member no longer has the community', async () => {
    const { svc, dropMember, messages } = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'Hello',
        assetIds: [],
      },
      member,
    );
    dropMember(member.id);
    await expect(svc.send(chat.id, messageInput('No'), member)).rejects.toThrow(
      'You are not a member of this community',
    );
    await expect(svc.editMessage(messages[0]!.id, 'Changed', member)).rejects.toThrow(
      'You are not a member of this community',
    );
  });

  it('refuses an edit when the chat is locked or the author has left', async () => {
    const { svc, flags, messages } = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'Hello',
        assetIds: [],
      },
      member,
    );
    const messageId = messages[0]!.id;
    await svc.flagMessage(messageId, 'spam', other);
    await svc.lock(chat.id, staff);
    expect(flags[0]).toMatchObject({ resolution: 'locked', resolvedBy: staff.id });
    await expect(svc.editMessage(messageId, 'Changed', member)).rejects.toThrow(
      'You cannot send in this chat',
    );
    await expect(svc.deleteMessage(messageId, member)).rejects.toThrow(
      'You cannot send in this chat',
    );
    await svc.unlock(chat.id, staff);
    await svc.leave(chat.id, member);
    await expect(svc.editMessage(messageId, 'Changed', member)).rejects.toThrow(
      'You are not in this chat',
    );
  });

  it('gives a moderator of another community only what any participant has', async () => {
    const { svc } = harness();
    const chat = await svc.startGroup(
      {
        communityId: COMMUNITY,
        orgUserIds: [other.id, moderator.id],
      },
      member,
    );
    const sent = await svc.send(
      chat.id,
      {
        body: 'Look',
        replyToId: null,
        assetIds: ['asset_1'],
      },
      member,
    );
    await svc.flagMessage(sent.id, 'spam', other);
    await expect(svc.deleteMessage(sent.id, moderator)).rejects.toThrow(
      'You cannot delete this message',
    );
    await expect(svc.lock(chat.id, moderator)).rejects.toThrow('You need communities:moderate');
    await expect(svc.resolveMessageFlags(sent.id, 'dismissed', moderator)).rejects.toThrow(
      'You need communities:moderate',
    );
    await svc.deleteMessage(sent.id, member);
    const own = await svc.send(chat.id, messageInput('Mine'), moderator);
    expect((await svc.deleteMessage(own.id, moderator)).deletedAt).toBeInstanceOf(Date);
  });

  it('lets staff delete a message in a locked chat they are not in', async () => {
    const { svc, flags, messages } = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'Hello',
        assetIds: [],
      },
      member,
    );
    const messageId = messages[0]!.id;
    await svc.flagMessage(messageId, 'spam', other);
    await svc.lock(chat.id, staff);
    const removed = await svc.deleteMessage(messageId, staff);
    expect(removed.deletedAt).toBeInstanceOf(Date);
    await expect(svc.deleteMessage(messageId, other)).rejects.toThrow(
      'You cannot delete this message',
    );
    expect(flags[0]).toMatchObject({ resolution: 'locked' });
  });

  it('sends a message request of only a photo', async () => {
    const { svc, chats, messages, attachments } = harness();
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: null,
        assetIds: ['ast_1'],
      },
      member,
    );
    expect(chat.status).toBe('pending');
    expect(chats).toHaveLength(1);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ body: '', deletedAt: null });
    expect(attachments).toEqual([{ messageId: messages[0]!.id, assetIds: ['ast_1'] }]);
  });

  it('refuses a message with neither text nor attachments', async () => {
    const { svc, chats } = harness({ settings: { firstMessageIsRequest: false } });
    await expect(
      svc.startDirect(
        { communityId: COMMUNITY, orgUserId: other.id, body: '', assetIds: [] },
        member,
      ),
    ).rejects.toThrow('A message needs text or an attachment');
    expect(chats).toHaveLength(0);
    const chat = await svc.startDirect(
      { communityId: COMMUNITY, orgUserId: other.id, body: null, assetIds: [] },
      member,
    );
    await expect(svc.send(chat.id, messageInput(''), member)).rejects.toThrow(
      'A message needs text or an attachment',
    );
    const photo = await svc.send(
      chat.id,
      { body: '', replyToId: null, assetIds: ['ast_1'] },
      member,
    );
    expect(photo.body).toBe('');
  });

  it('clears the text of a message only when it has attachments', async () => {
    const { svc } = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await svc.startDirect(
      { communityId: COMMUNITY, orgUserId: other.id, body: null, assetIds: [] },
      member,
    );
    const text = await svc.send(chat.id, messageInput('Hello'), member);
    await expect(svc.editMessage(text.id, '', member)).rejects.toThrow(
      'A message needs text or an attachment',
    );
    const photo = await svc.send(
      chat.id,
      { body: 'Look', replyToId: null, assetIds: ['ast_1'] },
      member,
    );
    const cleared = await svc.editMessage(photo.id, '', member);
    expect(cleared).toMatchObject({ id: photo.id, body: '' });
    expect(cleared.editedAt).toBeInstanceOf(Date);
  });

  it('checks the other person in a direct chat they left', async () => {
    const left = harness({ settings: { firstMessageIsRequest: false } });
    const input = { communityId: COMMUNITY, orgUserId: other.id, body: 'Hello', assetIds: [] };
    const chat = await left.svc.startDirect(input, member);
    await left.svc.leave(chat.id, other);
    await left.svc.send(chat.id, messageInput('Still there?'), member);
    left.block(COMMUNITY, other.id, member.id);
    await expect(left.svc.send(chat.id, messageInput('No'), member)).rejects.toThrow(
      'You cannot send in this chat',
    );
    const lapsed = harness({ settings: { firstMessageIsRequest: false } });
    const direct = await lapsed.svc.startDirect(input, member);
    await lapsed.svc.leave(direct.id, other);
    lapsed.dropMember(other.id);
    await expect(lapsed.svc.send(direct.id, messageInput('No'), member)).rejects.toThrow(
      'You cannot send in this chat',
    );
  });

  it('skips lapsed members in a group and refuses a direct chat with one', async () => {
    const { svc, dropMember } = harness({ settings: { firstMessageIsRequest: false } });
    const group = await svc.startGroup(
      {
        communityId: COMMUNITY,
        orgUserIds: [other.id, third.id],
      },
      member,
    );
    const direct = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: third.id,
        body: null,
        assetIds: [],
      },
      member,
    );
    dropMember(third.id);
    await svc.send(group.id, messageInput('Still here'), member);
    await expect(svc.send(direct.id, messageInput('No'), member)).rejects.toThrow(
      'You cannot send in this chat',
    );
  });

  it('checks only the added person against the people in the group, in one query', async () => {
    const { svc, block, queries } = harness();
    const chat = await svc.startGroup(
      {
        communityId: COMMUNITY,
        orgUserIds: [other.id, third.id],
      },
      member,
    );
    expect(queries.anyBlockedAmong).toBe(1);
    expect(queries.isBlocked).toBe(0);
    block(COMMUNITY, member.id, other.id);
    await svc.addParticipant(chat.id, fourth.id, third);
    expect(queries.blockedWith).toBe(1);
    expect(queries.isBlocked).toBe(0);
    await svc.leave(chat.id, fourth);
    block(COMMUNITY, fourth.id, third.id);
    await expect(svc.addParticipant(chat.id, fourth.id, member)).rejects.toThrow(
      'You cannot message this person',
    );
    await expect(
      svc.startGroup({ communityId: COMMUNITY, orgUserIds: [other.id, fourth.id] }, member),
    ).rejects.toThrow('You cannot message this person');
  });

  it('leaves a direct chat untouched when the send that would rejoin it is refused', async () => {
    const { svc, calls, users } = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: null,
        assetIds: [],
      },
      member,
    );
    await svc.leave(chat.id, member);
    await svc.block(COMMUNITY, member.id, other);
    const before = calls.length;
    await expect(
      svc.startDirect(
        {
          communityId: COMMUNITY,
          orgUserId: other.id,
          body: 'Back',
          assetIds: [],
        },
        member,
      ),
    ).rejects.toThrow('You cannot send in this chat');
    expect(calls).toHaveLength(before);
    expect(users.find((user) => user.orgUserId === member.id)?.leftAt).toBeInstanceOf(Date);
    await svc.unblock(COMMUNITY, member.id, other);
    await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: null,
        assetIds: [],
      },
      member,
    );
    expect(calls.at(-1)?.map((event) => event.type)).toEqual(['discussion.chat.updated']);
    expect(users.find((user) => user.orgUserId === member.id)?.leftAt).toBeNull();
  });

  it('opens a direct chat at once when either person is staff', async () => {
    const { svc } = harness();
    const fromStaff = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: member.id,
        body: null,
        assetIds: [],
      },
      staff,
    );
    expect(fromStaff.status).toBe('open');
    const toStaff = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: staff.id,
        body: null,
        assetIds: [],
      },
      other,
    );
    expect(toStaff.status).toBe('open');
    const between = await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: member.id,
        body: 'Hello',
        assetIds: [],
      },
      moderator,
    );
    expect(between.status).toBe('pending');
  });

  it('returns the existing flag when a message is flagged again', async () => {
    const { svc, calls, flags } = harness({ settings: { firstMessageIsRequest: false } });
    await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'Hello',
        assetIds: [],
      },
      member,
    );
    const messageId = String(dataOf(calls[0]![1]!).id);
    const first = await svc.flagMessage(messageId, 'spam', other);
    const before = calls.length;
    const again = await svc.flagMessage(messageId, 'again', other);
    expect(again.id).toBe(first.id);
    expect(again.reason).toBe('spam');
    expect(calls).toHaveLength(before);
    expect(flags).toHaveLength(1);
  });

  it('records a new flag and emits message.reported when a message is flagged again after a dismissal', async () => {
    const { svc, calls, flags } = harness({ settings: { firstMessageIsRequest: false } });
    await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'Hello',
        assetIds: [],
      },
      member,
    );
    const messageId = String(dataOf(calls[0]![1]!).id);
    const first = await svc.flagMessage(messageId, 'spam', other);
    await svc.resolveMessageFlags(messageId, 'dismissed', staff);
    const before = calls.length;
    const again = await svc.flagMessage(messageId, 'still spam', other);
    expect(again.id).not.toBe(first.id);
    expect(again).toMatchObject({ reason: 'still spam', resolvedAt: null });
    expect(
      calls
        .slice(before)
        .flat()
        .map((event) => event.type),
    ).toEqual(['discussion.message.reported']);
    expect(flags.map((flag) => [flag.id, flag.resolution])).toEqual([
      [first.id, 'dismissed'],
      [again.id, null],
    ]);
  });
});

describe('message mentions', () => {
  const mentionedIn = (event: NewDomainEvent | undefined) =>
    (event?.data as { mentionedOrgUserIds?: string[] } | undefined)?.mentionedOrgUserIds;

  async function group() {
    const h = harness();
    const chat = await h.svc.startGroup(
      {
        communityId: COMMUNITY,
        orgUserIds: [other.id, third.id, fourth.id],
      },
      member,
    );
    await h.svc.leave(chat.id, fourth);
    return { ...h, chat };
  }

  it('keeps the participants still in the chat and carries them on the sent event', async () => {
    const { svc, calls, mentions, chat } = await group();
    const sent = await svc.send(
      chat.id,
      messageInput('<@ou_other> <@ou_fourth> <@ou_out> <@ou_other>'),
      member,
    );
    const event = calls
      .flat()
      .filter((row) => row.type === 'discussion.message.sent')
      .at(-1);
    expect(mentionedIn(event)).toEqual([other.id]);
    expect(mentions.rows.map((row) => [row.itemId, row.orgUserId])).toEqual([[sent.id, other.id]]);
  });

  it('carries the mentions of the first message of a direct chat', async () => {
    const { svc, calls } = harness({ settings: { firstMessageIsRequest: false } });
    await svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: 'hey <@ou_other> <@ou_third>',
        assetIds: [],
      },
      member,
    );
    const event = calls.flat().find((row) => row.type === 'discussion.message.sent');
    expect(mentionedIn(event)).toEqual([other.id]);
  });

  it('replaces the mentions on an edit and drops them with the deleted message', async () => {
    const { svc, mentions, chat } = await group();
    const sent = await svc.send(chat.id, messageInput('hi <@ou_other>'), member);
    await svc.editMessage(sent.id, 'hi <@ou_third>', member);
    expect(mentions.rows.map((row) => row.orgUserId)).toEqual([third.id]);
    await svc.deleteMessage(sent.id, member);
    expect(mentions.rows).toEqual([]);
  });
});

describe('message events', () => {
  const dataOfLast = (calls: NewDomainEvent[][], type: string) =>
    calls
      .flat()
      .filter((row) => row.type === type)
      .at(-1)?.data as Record<string, unknown> | undefined;

  it('announces only a person’s first reaction as added, and every change as changed', async () => {
    const h = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await h.svc.startDirect(
      {
        communityId: COMMUNITY,
        orgUserId: other.id,
        body: null,
        assetIds: [],
      },
      member,
    );
    const sent = await h.svc.send(chat.id, messageInput('hi'), member);
    h.calls.length = 0;
    await h.svc.setReaction(sent.id, '👍', other);
    await h.svc.setReaction(sent.id, '👍', other);
    await h.svc.setReaction(sent.id, '🎉', other);
    await h.svc.setReaction(sent.id, null, other);
    await h.svc.setReaction(sent.id, null, other);
    const where = {
      messageId: sent.id,
      chatId: chat.id,
      communityId: COMMUNITY,
      orgUserId: other.id,
    };
    expect(h.calls.flat().map((event) => [event.type, event.data])).toEqual([
      ['discussion.message.reaction.added', { ...where, reaction: '👍' }],
      ['discussion.message.reactions.changed', { ...where, reaction: '👍' }],
      ['discussion.message.reactions.changed', { ...where, reaction: '🎉' }],
      ['discussion.message.reactions.changed', { ...where, reaction: null }],
    ]);
  });

  it('leaves the client id out of message event data', async () => {
    const h = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await h.svc.startGroup(
      { communityId: COMMUNITY, orgUserIds: [other.id, third.id] },
      member,
    );
    const sent = await h.svc.send(
      chat.id,
      { ...messageInput('hi'), clientId: '0f6c3a52-8f1e-4d8a-9a3b-4f1b2c3d4e5f' },
      member,
    );
    expect(sent.clientId).toBe('0f6c3a52-8f1e-4d8a-9a3b-4f1b2c3d4e5f');
    await h.svc.editMessage(sent.id, 'hello', member);
    await h.svc.deleteMessage(sent.id, member);
    const messageEvents = h.calls
      .flat()
      .filter((event) => event.type.startsWith('discussion.message.'));
    expect(messageEvents.map((event) => event.type)).toEqual([
      'discussion.message.sent',
      'discussion.message.updated',
      'discussion.message.deleted',
    ]);
    for (const event of messageEvents) {
      expect(dataOf(event)).not.toHaveProperty('clientId');
    }
  });

  it('announces an edit with the people it newly mentions', async () => {
    const h = harness();
    const chat = await h.svc.startGroup(
      {
        communityId: COMMUNITY,
        orgUserIds: [other.id, third.id],
      },
      member,
    );
    const sent = await h.svc.send(chat.id, messageInput('hi <@ou_other>'), member);
    await h.svc.editMessage(sent.id, 'hi <@ou_other> <@ou_third> <@ou_out>', member);
    expect(dataOfLast(h.calls, 'discussion.message.updated')).toMatchObject({
      id: sent.id,
      body: 'hi <@ou_other> <@ou_third> <@ou_out>',
      mentionedOrgUserIds: [third.id],
    });
    expect(
      h.calls
        .flat()
        .filter((row) => row.type === 'discussion.message.updated')
        .at(-1)?.metadata,
    ).toEqual({ actorId: member.id, chatStatus: 'open' });
    await h.svc.editMessage(sent.id, 'hi <@ou_third>', member);
    expect(dataOfLast(h.calls, 'discussion.message.updated')?.mentionedOrgUserIds).toEqual([]);
  });
});

describe('unread in a chat', () => {
  it('counts the messages after the read marker that others sent, with the latest', async () => {
    const { svc, messages } = harness();
    const chat = await svc.startGroup(
      {
        communityId: COMMUNITY,
        orgUserIds: [other.id, third.id],
      },
      member,
    );
    const sent = [
      await svc.send(chat.id, messageInput('one'), other),
      await svc.send(chat.id, messageInput('mine'), member),
      await svc.send(chat.id, messageInput('two'), third),
      await svc.send(chat.id, messageInput('three'), other),
    ];
    sent.forEach((message, index) => {
      messages.find((row) => row.id === message.id)!.createdAt = new Date(index * 60_000);
    });
    expect(await svc.unreadInChat(ORG, chat.id, member.id)).toEqual({
      count: 3,
      latest: { messageId: sent[3]!.id, senderOrgUserId: other.id, body: 'three' },
    });
    await svc.markRead(chat.id, sent[2]!.id, member);
    expect(await svc.unreadInChat(ORG, chat.id, member.id)).toEqual({
      count: 1,
      latest: { messageId: sent[3]!.id, senderOrgUserId: other.id, body: 'three' },
    });
    await svc.markRead(chat.id, sent[3]!.id, member);
    expect(await svc.unreadInChat(ORG, chat.id, member.id)).toEqual({ count: 0, latest: null });
    expect((await svc.unreadInChat(ORG, chat.id, other.id)).count).toBe(2);
  });
});

describe('chat moderation on communities:moderate', () => {
  async function room(communityId = COMMUNITY) {
    const h = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await h.svc.startGroup(
      { communityId, orgUserIds: [other.id, emma.id, moderator.id] },
      member,
    );
    const sent = await h.svc.send(
      chat.id,
      { body: 'Look <@ou_other>', replyToId: null, assetIds: ['asset_1'] },
      member,
    );
    return { ...h, chat, sent };
  }

  it('lets a moderator of the community delete another person’s message', async () => {
    const { svc, sent } = await room();
    await expect(svc.deleteMessage(sent.id, other)).rejects.toThrow(
      'You cannot delete this message',
    );
    await expect(svc.deleteMessage(sent.id, moderator)).rejects.toThrow(
      'You cannot delete this message',
    );
    expect((await svc.deleteMessage(sent.id, emma)).deletedAt).toBeInstanceOf(Date);
  });

  it('refuses a moderator of the community deleting a message in another community', async () => {
    const { svc, sent } = await room('cmy_2');
    await expect(svc.deleteMessage(sent.id, emma)).rejects.toThrow(
      'You cannot delete this message',
    );
    expect((await svc.deleteMessage(sent.id, moderator)).deletedAt).toBeInstanceOf(Date);
  });

  it('lets only a moderator of the community lock, unlock and resolve flags', async () => {
    const { svc, chat, sent, flags } = await room();
    await svc.flagMessage(sent.id, 'spam', other);
    for (const actor of [other, moderator]) {
      await expect(svc.lock(chat.id, actor)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(svc.unlock(chat.id, actor)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(svc.resolveMessageFlags(sent.id, 'dismissed', actor)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    }
    await svc.resolveMessageFlags(sent.id, 'dismissed', emma);
    expect(flags[0]).toMatchObject({ resolution: 'dismissed', resolvedBy: emma.id });
    expect((await svc.lock(chat.id, emma)).lockedAt).toBeInstanceOf(Date);
    expect((await svc.unlock(chat.id, emma)).lockedAt).toBeNull();
  });

  it('refuses a moderator of one community the locks of another', async () => {
    const { svc, chat } = await room('cmy_2');
    await expect(svc.lock(chat.id, emma)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await svc.lock(chat.id, moderator)).lockedAt).toBeInstanceOf(Date);
  });
});

describe('direct message rules on team', () => {
  const direct = (orgUserId: string, communityId = COMMUNITY) => ({
    communityId,
    orgUserId,
    body: 'Hello',
    assetIds: [],
  });

  it('applies memberToMember between two members', async () => {
    const { svc } = harness({ settings: { memberToMember: false } });
    await expect(svc.startDirect(direct(other.id), member)).rejects.toThrow(
      'You cannot message this person',
    );
    await expect(svc.startDirect(direct(emma.id), member)).resolves.toBeDefined();
  });

  it('applies memberToTeam from a member to someone who is team in the community', async () => {
    const { svc } = harness({ settings: { memberToTeam: false } });
    await expect(svc.startDirect(direct(emma.id), member)).rejects.toThrow(
      'You cannot message this person',
    );
    await expect(svc.startDirect(direct(other.id), member)).resolves.toBeDefined();
    await expect(svc.startDirect(direct(emma.id, 'cmy_2'), member)).resolves.toBeDefined();
  });

  it('applies teamToAnyone from someone who is team in the community', async () => {
    const { svc } = harness({ settings: { teamToAnyone: false } });
    await expect(svc.startDirect(direct(member.id), emma)).rejects.toThrow(
      'You cannot message this person',
    );
    await expect(svc.startDirect(direct(emma.id), member)).resolves.toBeDefined();
    await expect(svc.startDirect(direct(member.id, 'cmy_2'), emma)).resolves.toBeDefined();
  });

  it('treats Emma as team in Spring cohort: a first DM to or from her is not a request', async () => {
    const { svc } = harness();
    expect((await svc.startDirect(direct(emma.id), member)).status).toBe('open');
    expect((await svc.startDirect(direct(other.id), emma)).status).toBe('open');
    expect((await svc.startDirect(direct(other.id), member)).status).toBe('pending');
  });

  it('treats Emma as a member in a community where she holds nothing', async () => {
    const { svc } = harness();
    expect((await svc.startDirect(direct(emma.id, 'cmy_2'), member)).status).toBe('pending');
    expect((await svc.startDirect(direct(other.id, 'cmy_2'), emma)).status).toBe('pending');
  });
});

describe('read marks', () => {
  it('moves the read mark only forward and records each move once', async () => {
    const h = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await h.svc.startGroup(
      { communityId: COMMUNITY, orgUserIds: [other.id, third.id] },
      member,
    );
    const first = await h.svc.send(chat.id, messageInput('one'), other);
    const second = await h.svc.send(chat.id, messageInput('two'), other);
    h.messages.find((row) => row.id === first.id)!.createdAt = new Date(1000);
    h.messages.find((row) => row.id === second.id)!.createdAt = new Date(2000);
    h.calls.length = 0;
    await h.svc.markRead(chat.id, second.id, member);
    await h.svc.markRead(chat.id, first.id, member);
    await h.svc.markRead(chat.id, second.id, member);
    expect(h.users.find((user) => user.orgUserId === member.id)?.lastReadMessageId).toBe(second.id);
    expect(h.calls.flat().map((event) => [event.type, event.data])).toEqual([
      [
        'discussion.chat.read',
        {
          chatId: chat.id,
          communityId: COMMUNITY,
          orgUserId: member.id,
          lastReadMessageId: second.id,
        },
      ],
    ]);
  });
});

describe('client ids', () => {
  const CLIENT_ID = '7d3b9f2e-1c4a-4b5d-8e6f-0a1b2c3d4e5f';

  async function room() {
    const h = harness({ settings: { firstMessageIsRequest: false } });
    const chat = await h.svc.startGroup(
      { communityId: COMMUNITY, orgUserIds: [other.id, third.id] },
      member,
    );
    h.calls.length = 0;
    return { ...h, chat };
  }

  it('returns the stored message for a repeat send and records nothing', async () => {
    const h = await room();
    const first = await h.svc.send(
      h.chat.id,
      { ...messageInput('hi'), clientId: CLIENT_ID },
      member,
    );
    const repeat = await h.svc.send(
      h.chat.id,
      { ...messageInput('hi again'), clientId: CLIENT_ID },
      member,
    );
    expect(repeat.id).toBe(first.id);
    expect(repeat.body).toBe('hi');
    expect(h.messages).toHaveLength(1);
    expect(h.calls.flat().map((event) => event.type)).toEqual(['discussion.message.sent']);
  });

  it('treats the same client id from another member as a new message', async () => {
    const h = await room();
    const mine = await h.svc.send(
      h.chat.id,
      { ...messageInput('hi'), clientId: CLIENT_ID },
      member,
    );
    const theirs = await h.svc.send(
      h.chat.id,
      { ...messageInput('hey'), clientId: CLIENT_ID },
      other,
    );
    expect(theirs.id).not.toBe(mine.id);
    expect(h.messages).toHaveLength(2);
  });

  it('returns the winner’s message to the send that lost the race to the unique index', async () => {
    const h = await room();
    const first = await h.svc.send(
      h.chat.id,
      { ...messageInput('hi'), clientId: CLIENT_ID },
      member,
    );
    h.race.missClientId = true;
    const loser = await h.svc.send(
      h.chat.id,
      { ...messageInput('hi'), clientId: CLIENT_ID },
      member,
    );
    expect(loser.id).toBe(first.id);
    expect(h.messages).toHaveLength(1);
    expect(h.calls.flat().map((event) => event.type)).toEqual(['discussion.message.sent']);
  });
});

describe('typing and live streams', () => {
  function recordingPubSub() {
    const published: JsonValue[] = [];
    const pubsub: PubSub = {
      async publish(_channel, message) {
        published.push(message);
      },
      subscribe: () => () => {},
      async start() {},
      async stop() {},
    };
    return { pubsub, published };
  }

  it('publishes typing for an active participant and drops a repeat within 2 s', async () => {
    const { pubsub, published } = recordingPubSub();
    const h = harness({ settings: { firstMessageIsRequest: false }, pubsub });
    const chat = await h.svc.startGroup(
      { communityId: COMMUNITY, orgUserIds: [other.id, third.id] },
      member,
    );
    await h.svc.typing(chat.id, member);
    await h.svc.typing(chat.id, member);
    await h.svc.typing(chat.id, other);
    expect(published).toEqual([
      expect.objectContaining({
        event: 'typing',
        orgId: ORG,
        communityId: COMMUNITY,
        chatId: chat.id,
        orgUserId: member.id,
      }),
      expect.objectContaining({ event: 'typing', orgUserId: other.id }),
    ]);
    const until = new Date((published[0] as { until: string }).until).getTime();
    expect(until - Date.now()).toBeGreaterThan(4000);
    expect(until - Date.now()).toBeLessThanOrEqual(5000);
    await expect(h.svc.typing(chat.id, fourth)).rejects.toBeInstanceOf(ForbiddenError);
    await h.svc.lock(chat.id, staff);
    await expect(h.svc.typing(chat.id, third)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses a stream without a PubSub and to a non-member', async () => {
    const plain = harness();
    await expect(plain.svc.watch(COMMUNITY, member)).rejects.toBeInstanceOf(UnavailableError);
    const opened: unknown[] = [];
    const live = harness({
      hub: {
        open(registration) {
          opened.push(registration);
          return (async function* () {
            yield { type: 'ready' as const, heartbeatMs: 25_000 };
          })();
        },
      },
    });
    await expect(live.svc.watch(COMMUNITY, outsider)).rejects.toBeInstanceOf(ForbiddenError);
    const stream = (await live.svc.watch(COMMUNITY, member))[Symbol.asyncIterator]();
    expect((await stream.next()).value).toEqual({ type: 'ready', heartbeatMs: 25_000 });
    expect(opened).toEqual([{ communityId: COMMUNITY, actor: member }]);
  });
});
