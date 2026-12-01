import { describe, expect, it, vi } from 'vitest';
import { NotFoundError } from '../../shared/errors.js';
import { createCapturingLogger } from '../../shared/logger.js';
import type { NewDomainEvent } from '../../shared/ports.js';
import { NotificationsServiceImpl } from './service.js';
import { actorWith } from '../../organizations/index.js';
import type { AutomationsRepository, AutomationsUnitOfWork } from '../ports.js';

const ACTOR = { ...actorWith({ id: 'ou_1', orgId: 'org_1' }), userId: 'usr_1' };

type Repo = Pick<AutomationsRepository, 'markRead' | 'markAllRead'>;

function fakeRepo(over: Partial<Repo> = {}): Repo {
  return {
    markRead: vi.fn(async () => true),
    markAllRead: vi.fn(async () => 0),
    ...over,
  };
}

function build(repo: Repo, failAppend = false) {
  const appended: NewDomainEvent[] = [];
  const uow: AutomationsUnitOfWork = {
    run: async (fn) => {
      const pending: NewDomainEvent[] = [];
      const result = await fn({
        automations: repo as AutomationsRepository,
        credentials: {} as never,
        outbox: {
          append: async (events) => {
            if (failAppend) {
              throw new Error('outbox failed');
            }
            pending.push(...events);
          },
        },
      });
      appended.push(...pending);
      return result;
    },
  };
  return { svc: new NotificationsServiceImpl({ uow }), appended, uow };
}

describe('NotificationsService', () => {
  it('logs each read mark at info', async () => {
    const { logger, entries } = createCapturingLogger();
    const repo = fakeRepo({ markAllRead: vi.fn(async () => 3) });
    const svc = new NotificationsServiceImpl({ uow: build(repo).uow, logger });
    await svc.markRead('ntf_1', ACTOR);
    await svc.markAllRead({}, ACTOR);
    expect(entries.map((entry) => [entry.level, entry.msg, entry.meta])).toEqual([
      [
        'info',
        'notification marked read',
        { orgId: 'org_1', userId: 'usr_1', notificationId: 'ntf_1' },
      ],
      ['info', 'notifications marked read', { orgId: 'org_1', userId: 'usr_1', marked: 3 }],
    ]);
  });

  it('marks only the acting member’s notifications, never another member’s', async () => {
    const repo = fakeRepo({
      markRead: vi.fn(async (_orgId, userId, id) => userId === 'usr_james' && id === 'ntf_james'),
    });
    const { svc, appended } = build(repo);
    const sarah = { ...actorWith({ id: 'ou_sarah', orgId: 'org_1' }), userId: 'usr_sarah' };
    await expect(svc.markRead('ntf_james', sarah)).rejects.toBeInstanceOf(NotFoundError);
    expect(repo.markRead).toHaveBeenCalledWith('org_1', 'usr_sarah', 'ntf_james', expect.any(Date));
    expect(appended).toEqual([]);
  });

  it('marks one read, and throws NotFoundError when it is not the person’s', async () => {
    const repo = fakeRepo({ markRead: vi.fn(async (_o, _u, id) => id === 'ntf_1') });
    const { svc } = build(repo);
    await expect(svc.markRead('ntf_1', ACTOR)).resolves.toBeUndefined();
    await expect(svc.markRead('ntf_x', ACTOR)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('marks the notifications matching the filter read', async () => {
    const repo = fakeRepo({ markAllRead: vi.fn(async () => 3) });
    const { svc } = build(repo);
    await expect(
      svc.markAllRead({ reason: ['comment_author', 'thread_participant'] }, ACTOR),
    ).resolves.toEqual({ marked: 3 });
    expect(repo.markAllRead).toHaveBeenCalledWith(
      'org_1',
      'usr_1',
      { reason: ['comment_author', 'thread_participant'] },
      expect.any(Date),
    );
  });

  it('emits automation.notifications.read for one read mark and for a filter', async () => {
    const repo = fakeRepo({ markAllRead: vi.fn(async () => 3) });
    const { svc, appended } = build(repo);
    await svc.markRead('ntf_1', ACTOR);
    await svc.markAllRead({}, ACTOR);
    expect(appended.map((event) => [event.type, event.data, event.metadata])).toEqual([
      [
        'automation.notifications.read',
        { userId: 'usr_1', notificationId: 'ntf_1', marked: 1 },
        { actorId: 'ou_1' },
      ],
      [
        'automation.notifications.read',
        { userId: 'usr_1', notificationId: null, marked: 3 },
        { actorId: 'ou_1' },
      ],
    ]);
  });

  it('emits nothing when the filter marks none', async () => {
    const { svc, appended } = build(fakeRepo());
    await expect(svc.markAllRead({}, ACTOR)).resolves.toEqual({ marked: 0 });
    expect(appended).toEqual([]);
  });

  it('fails the read mark when its event cannot be saved', async () => {
    const repo = fakeRepo({ markAllRead: vi.fn(async () => 2) });
    const { svc, appended } = build(repo, true);
    await expect(svc.markRead('ntf_1', ACTOR)).rejects.toThrow('outbox failed');
    await expect(svc.markAllRead({}, ACTOR)).rejects.toThrow('outbox failed');
    expect(appended).toEqual([]);
  });
});
