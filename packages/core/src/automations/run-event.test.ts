import { describe, expect, it } from 'vitest';
import type { DomainEvent } from '../shared/ports.js';
import { publicRunEvent } from './run-event.js';

const envelope = {
  version: 1,
  id: 'evt_9',
  orgId: 'org_1',
  occurredAt: '2026-01-01T00:00:00Z',
};

describe('publicRunEvent', () => {
  it.each([
    {
      type: 'discussion.message.sent',
      hidden: 'body',
      data: {
        orgId: 'org_1',
        id: 'msg_1',
        communityId: 'cmy_1',
        chatId: 'cht_1',
        orgUserId: 'ou_1',
        body: 'my private message',
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    },
    {
      type: 'organization.invite.created',
      hidden: 'tokenHash',
      data: {
        id: 'inv_1',
        orgId: 'org_1',
        email: 'emma@example.com',
        roleKey: 'member',
        status: 'pending',
        invitedBy: 'ou_1',
        tokenHash: 'hash',
        expiresAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    },
  ])('keeps only the published fields of a $type event', ({ type, hidden, data }) => {
    const event = {
      ...envelope,
      type,
      metadata: { requestId: 'req_1' },
      data,
    } as unknown as DomainEvent;

    const shown = publicRunEvent(event);

    expect(shown).not.toHaveProperty('metadata');
    expect(shown).toMatchObject({ ...envelope, type });
    expect(shown.data).not.toHaveProperty(hidden);
    expect(shown.data).toEqual(expect.objectContaining({ id: data.id, orgId: 'org_1' }));
  });

  it('shows no data for an event type that publishes none', () => {
    const event = { ...envelope, type: 'automation.created', data: { id: 'atm_1' } } as DomainEvent;

    expect(publicRunEvent(event).data).toBeNull();
  });

  it('shows the data of a schedule as it is', () => {
    const data = { automationId: 'atm_1', firedAt: '2026-01-01T09:00:00.000Z' };
    const event = { ...envelope, type: 'automation.schedule.fired', data } as DomainEvent;

    expect(publicRunEvent(event).data).toEqual(data);
  });
});
