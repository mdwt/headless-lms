import { describe, expect, it, vi } from 'vitest';
import { discussionEvents } from '../../discussion/index.js';
import { entitlementEvents } from '../../entitlements/index.js';
import type { DomainEvent, NewDomainEvent } from '../../shared/ports.js';
import type { Message } from '../../types/index.js';
import type { AutomationsRepository, AutomationsUnitOfWork } from '../ports.js';
import { NotificationReadOnAction } from './read-on-action.js';

const ORG = 'org_1';
const T = new Date('2026-11-01T00:00:00Z');
const NOW = new Date('2026-11-03T12:00:00Z');
const USERS: Record<string, string> = { ou_sarah: 'usr_sarah', ou_james: 'usr_james' };

const CHAT = {
  orgId: ORG,
  id: 'cht_1',
  communityId: 'cmy_1',
  kind: 'direct' as const,
  status: 'open' as const,
  createdBy: 'ou_james',
  lockedAt: null,
  lockedBy: null,
  createdAt: T,
  updatedAt: T,
  participantIds: ['ou_james', 'ou_sarah'],
};

const MEMBER = {
  orgId: ORG,
  id: 'spm_1',
  communityId: 'cmy_1',
  spaceId: 'spc_speaking',
  orgUserId: 'ou_sarah',
  status: 'active' as const,
  source: 'invite' as const,
  createdAt: T,
  updatedAt: T,
};

function ready(
  made: { type: string; version: number; orgId: string; data: unknown },
  metadata?: DomainEvent['metadata'],
): DomainEvent {
  return {
    id: 'evt_1',
    occurredAt: '2026-11-03T09:00:00.000Z',
    type: made.type,
    version: made.version,
    orgId: made.orgId,
    data: made.data,
    ...(metadata ? { metadata } : {}),
  };
}

const SENT: Record<string, Date> = {
  msg_early: new Date('2026-11-02T10:00:00.100Z'),
  msg_read: new Date('2026-11-02T10:00:05.200Z'),
  msg_later: new Date('2026-11-02T10:00:05.700Z'),
};

function build(marked = 1, unread: string[] = ['msg_later', 'msg_early', 'msg_read']) {
  const markReadAbout = vi.fn<AutomationsRepository['markReadAbout']>(async () => marked);
  const unreadSubjectIds = vi.fn<AutomationsRepository['unreadSubjectIds']>(async () => unread);
  const appended: NewDomainEvent[] = [];
  const uow: AutomationsUnitOfWork = {
    run: async (fn) =>
      fn({
        automations: { markReadAbout, unreadSubjectIds } as unknown as AutomationsRepository,
        credentials: {} as never,
        outbox: {
          append: async (events) => {
            appended.push(...events);
          },
        },
      }),
  };
  const handler = new NotificationReadOnAction({
    uow,
    reads: {
      userIdsOf: async (_orgId, ids) =>
        Object.fromEntries(ids.filter((id) => USERS[id]).map((id) => [id, USERS[id]!])),
    },
    chats: {
      findMessage: async (_orgId, id) =>
        SENT[id] ? ({ id, createdAt: SENT[id] } as Message) : null,
    },
    now: () => NOW,
  });
  return { handler, markReadAbout, appended };
}

const accepted = (status: 'open' | 'pending' | 'closed', previousStatus?: string) =>
  ready(
    discussionEvents.chatUpdated.make({ orgId: ORG, data: { ...CHAT, status } }),
    previousStatus ? { actorId: 'ou_sarah', previousStatus } : { actorId: 'ou_sarah' },
  );

const joined = (previousStatus: string) =>
  ready(entitlementEvents.spaceMemberUpdated.make({ orgId: ORG, data: MEMBER }), {
    actorId: 'ou_sarah',
    previousStatus,
  });

const read = ready(
  discussionEvents.chatRead.make({
    orgId: ORG,
    data: {
      chatId: 'cht_1',
      communityId: 'cmy_1',
      orgUserId: 'ou_sarah',
      lastReadMessageId: 'msg_read',
    },
  }),
  { actorId: 'ou_sarah' },
);

describe('NotificationReadOnAction', () => {
  it('marks the message request read when the recipient accepts it', async () => {
    const { handler, markReadAbout, appended } = build();
    await handler.handle(accepted('open', 'pending'));
    expect(markReadAbout).toHaveBeenCalledWith(
      ORG,
      'usr_sarah',
      { type: 'chat.request', subject: { type: 'chat', id: 'cht_1' } },
      NOW,
    );
    expect(appended).toEqual([
      expect.objectContaining({
        type: 'automation.notifications.read',
        data: { userId: 'usr_sarah', notificationId: null, marked: 1 },
      }),
    ]);
  });

  it('marks the message request read when the recipient declines it', async () => {
    const { handler, markReadAbout } = build();
    await handler.handle(accepted('closed', 'pending'));
    expect(markReadAbout).toHaveBeenCalledWith(
      ORG,
      'usr_sarah',
      { type: 'chat.request', subject: { type: 'chat', id: 'cht_1' } },
      NOW,
    );
  });

  it('marks the space invitation read when the person accepts it', async () => {
    const { handler, markReadAbout } = build();
    await handler.handle(joined('invited'));
    expect(markReadAbout).toHaveBeenCalledWith(
      ORG,
      'usr_sarah',
      { type: 'space.invited', subject: { type: 'space', id: 'spc_speaking' } },
      NOW,
    );
  });

  it('marks the message notifications of a chat read up to the time of the message read', async () => {
    const { handler, markReadAbout } = build();
    await handler.handle(read);
    expect(markReadAbout).toHaveBeenCalledWith(
      ORG,
      'usr_sarah',
      {
        type: 'message.sent',
        parent: { type: 'chat', id: 'cht_1' },
        subjectIds: ['msg_early', 'msg_read'],
      },
      NOW,
    );
  });

  it('marks nothing when no message notification of the chat was sent by the message read', async () => {
    const { handler, markReadAbout, appended } = build(1, ['msg_later', 'msg_gone']);
    await handler.handle(read);
    expect(markReadAbout).not.toHaveBeenCalled();
    expect(appended).toEqual([]);
  });

  it('marks nothing for other changes', async () => {
    const { handler, markReadAbout } = build();
    await handler.handle(accepted('open'));
    await handler.handle(accepted('pending', 'pending'));
    await handler.handle(joined('requested'));
    await handler.handle(
      ready(
        discussionEvents.chatRead.make({
          orgId: ORG,
          data: {
            chatId: 'cht_1',
            communityId: 'cmy_1',
            orgUserId: 'ou_gone',
            lastReadMessageId: 'msg_read',
          },
        }),
      ),
    );
    expect(markReadAbout).not.toHaveBeenCalled();
  });

  it('raises no read event when nothing was unread', async () => {
    const { handler, appended } = build(0);
    await handler.handle(read);
    expect(appended).toEqual([]);
  });
});
