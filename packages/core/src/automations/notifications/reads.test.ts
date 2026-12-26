import { describe, expect, it, vi } from 'vitest';
import type { OrgUser } from '../../types/index.js';
import { notificationReads, type NotificationReadsDeps } from './reads.js';

const reject = async (): Promise<never> => {
  throw new Error('not expected');
};

function deps(over: Partial<NotificationReadsDeps> = {}): NotificationReadsDeps {
  return {
    content: {
      lookupSpace: reject,
      lookupSpaces: reject,
      lookupActivity: reject,
      lookupModule: reject,
      lookupEvent: reject,
      listContentTitles: reject,
      findBundleItems: reject,
      publishedAmong: reject,
    },
    entitlements: {
      communitiesOpenedBy: reject,
      communityMembersAmong: reject,
      spaceOpenersAmong: reject,
      spaceOpeners: reject,
      countActiveSpaceMembers: reject,
      communityIdsOpenedFor: reject,
      grant: reject,
      openSpacesFor: reject,
      communityMemberIds: reject,
      grantedOrgUserIds: reject,
      contentLostBy: reject,
    },
    organizations: {
      getById: reject,
      actorFor: reject,
      systemActor: (orgId: string) => ({ id: 'system', orgId }) as never,
      holders: reject,
      findRole: reject,
      displayNames: reject,
      getOrgUsersByIds: reject,
    },
    posts: { find: reject, publishedBetween: reject },
    subscriptions: { followerIds: reject, itemSubscriptions: reject, mutedAmong: reject },
    discussion: { getComment: reject, commenterIds: reject },
    chats: {
      chatSummary: reject,
      latestMessageBody: reject,
      isBlocked: reject,
      unreadInChat: reject,
      findMessage: reject,
    },
    settings: { switchedOn: reject },
    notifications: { usersNotified: reject },
    bodies: { parse: (body: string) => ({ text: body, mentions: [], assetIds: [] }) },
    ...over,
  };
}

const base = deps();

describe('notificationReads', () => {
  it('reads thread participants of a post or a course activity from discussion', async () => {
    const commenterIds = vi.fn(async () => ['ou_sarah']);
    const reads = notificationReads(deps({ discussion: { ...base.discussion, commenterIds } }));
    await expect(reads.threadParticipants('org_1', { type: 'post', id: 'pst_1' })).resolves.toEqual(
      ['ou_sarah'],
    );
    await reads.threadParticipants('org_1', { type: 'activity', id: 'act_1' });
    await expect(reads.threadParticipants('org_1', { type: 'chat', id: 'cht_1' })).resolves.toEqual(
      [],
    );
    expect(commenterIds.mock.calls).toEqual([
      ['org_1', { postId: 'pst_1' }],
      ['org_1', { activityId: 'act_1' }],
    ]);
  });

  it('passes mutes, members, switched-on members, holders and unread messages through', async () => {
    const mutedAmong = vi.fn(async () => ['ou_emma']);
    const communityMemberIds = vi.fn(async () => ['ou_1']);
    const grantedOrgUserIds = vi.fn(async () => ['ou_2']);
    const switchedOn = vi.fn(async () => ['ou_3']);
    const unreadInChat = vi.fn(async () => ({ count: 2, latest: null }));
    const reads = notificationReads(
      deps({
        subscriptions: { ...base.subscriptions, mutedAmong },
        entitlements: { ...base.entitlements, communityMemberIds, grantedOrgUserIds },
        settings: { switchedOn },
        chats: { ...base.chats, unreadInChat },
      }),
    );
    const at = new Date('2026-11-03T12:00:00Z');
    await expect(
      reads.mutedAmong('org_1', { type: 'space', id: 'spc_1' }, ['ou_emma'], at),
    ).resolves.toEqual(['ou_emma']);
    expect(mutedAmong).toHaveBeenCalledWith(
      'org_1',
      { type: 'space', id: 'spc_1' },
      ['ou_emma'],
      at,
    );
    await expect(reads.communityMembers('org_1', 'cmy_1')).resolves.toEqual(['ou_1']);
    await expect(reads.courseMembers('org_1', 'crs_1')).resolves.toEqual(['ou_2']);
    expect(grantedOrgUserIds).toHaveBeenCalledWith('org_1', 'crs_1');
    await expect(reads.switchedOn('org_1', 'cmy_1', 'new_posts', 'spc_1')).resolves.toEqual([
      'ou_3',
    ]);
    await expect(reads.unreadInChat('org_1', 'cht_1', 'ou_sarah')).resolves.toEqual({
      count: 2,
      latest: null,
    });
  });

  it('reads the stored event and its attendees from entitlements', async () => {
    const lookupEvent = vi.fn(async () => ({ id: 'evn_1' }) as never);
    const grantedOrgUserIds = vi.fn(async () => ['ou_james', 'ou_emma']);
    const reads = notificationReads(
      deps({
        content: { ...base.content, lookupEvent },
        entitlements: { ...base.entitlements, grantedOrgUserIds },
      }),
    );
    await expect(reads.event('org_1', 'evn_1')).resolves.toEqual({ id: 'evn_1' });
    expect(lookupEvent).toHaveBeenCalledWith('org_1', 'evn_1');
    await expect(reads.eventAttendees('org_1', 'evn_1')).resolves.toEqual(['ou_james', 'ou_emma']);
    expect(grantedOrgUserIds).toHaveBeenCalledWith('org_1', 'evn_1');
  });

  it('names the spaces each person can open, with one read per space', async () => {
    const spaceOpenersAmong = vi.fn(async (_orgId: string, spaceId: string) =>
      spaceId === 'spc_1' ? ['ou_sarah', 'ou_james'] : ['ou_james'],
    );
    const reads = notificationReads(
      deps({
        content: {
          ...base.content,
          lookupSpaces: async () =>
            [
              { id: 'spc_1', name: 'Announcements' },
              { id: 'spc_2', name: 'Practice' },
            ] as never,
        },
        entitlements: { ...base.entitlements, spaceOpenersAmong },
      }),
    );
    await expect(
      reads.openSpaceNamesAmong('org_1', 'cmy_1', ['ou_sarah', 'ou_james', 'ou_emma']),
    ).resolves.toEqual({
      ou_sarah: ['Announcements'],
      ou_james: ['Announcements', 'Practice'],
    });
    expect(spaceOpenersAmong).toHaveBeenCalledTimes(2);
  });

  it('answers who was told of an item, and of a bundle with it before it was unpublished', async () => {
    const usersNotified = vi.fn(async (_orgId: string, filter: { subjectIds: string[] }) =>
      filter.subjectIds.includes('crs_1') ? ['usr_sarah'] : ['usr_james'],
    );
    const findBundleItems = vi.fn(async () => [{ bundleId: 'bnd_1', contentId: 'crs_1' }] as never);
    const reads = notificationReads(
      deps({
        content: { ...base.content, findBundleItems },
        organizations: {
          ...base.organizations,
          getOrgUsersByIds: async (_orgId, ids) =>
            ids.map((id) => ({ id, userId: `usr_${id.slice(3)}` }) as OrgUser),
        },
        notifications: { usersNotified },
      }),
    );
    const holders = ['ou_sarah', 'ou_james', 'ou_emma'];
    const unpublishedAt = new Date('2026-11-02T09:00:00Z');
    await expect(reads.toldOfAccess('org_1', 'crs_1', holders, null)).resolves.toEqual([
      'ou_sarah',
    ]);
    expect(findBundleItems).not.toHaveBeenCalled();
    await expect(reads.toldOfAccess('org_1', 'crs_1', holders, unpublishedAt)).resolves.toEqual([
      'ou_sarah',
      'ou_james',
    ]);
    expect(findBundleItems).toHaveBeenCalledWith('org_1', { contentIds: ['crs_1'] });
    expect(usersNotified).toHaveBeenLastCalledWith('org_1', {
      userIds: ['usr_sarah', 'usr_james', 'usr_emma'],
      types: ['access.granted', 'community.welcome'],
      subjectIds: ['bnd_1'],
      before: unpublishedAt,
    });
    await expect(reads.toldOfAccess('org_1', 'crs_1', [], null)).resolves.toEqual([]);
  });

  it('names an activity with its module and course', async () => {
    const reads = notificationReads(
      deps({
        content: {
          ...base.content,
          lookupActivity: async () =>
            ({
              id: 'act_1',
              moduleId: 'mod_1',
              courseId: 'crs_1',
              settings: { title: 'Lesson 3' },
            }) as never,
          lookupModule: async () => ({ id: 'mod_1', title: 'Week 1' }) as never,
          listContentTitles: async (_orgId, query) =>
            query.ids?.includes('crs_1') && query.type?.includes('course')
              ? [{ id: 'crs_1', title: 'Spanish in 90 Days', type: 'course' as const }]
              : [],
        },
      }),
    );
    await expect(reads.activity('org_1', 'act_1')).resolves.toEqual({
      title: 'Lesson 3',
      moduleTitle: 'Week 1',
      courseId: 'crs_1',
      courseTitle: 'Spanish in 90 Days',
    });
  });

  it('maps org users to people', async () => {
    const reads = notificationReads(
      deps({
        organizations: {
          ...base.organizations,
          getOrgUsersByIds: async () => [{ id: 'ou_sarah', userId: 'usr_sarah' } as OrgUser],
        },
      }),
    );
    await expect(reads.userIdsOf('org_1', ['ou_sarah', 'ou_gone'])).resolves.toEqual({
      ou_sarah: 'usr_sarah',
    });
  });

  it('describes a bundle, or a content item from its one content title lookup', async () => {
    const listContentTitles = vi.fn(async (_orgId: string, query: { ids?: string[] }) =>
      query.ids?.includes('evn_1')
        ? [{ id: 'evn_1', title: 'Conversation practice', type: 'event' as const }]
        : query.ids?.includes('bun_1')
          ? [{ id: 'bun_1', title: 'Everything', type: 'bundle' as const }]
          : [],
    );
    const reads = notificationReads(
      deps({
        content: {
          ...base.content,
          listContentTitles,
        },
      }),
    );
    await expect(reads.contentInfo('org_1', { contentId: 'evn_1' })).resolves.toEqual({
      title: 'Conversation practice',
      type: 'event',
    });
    await expect(reads.contentInfo('org_1', { bundleId: 'bun_1' })).resolves.toEqual({
      title: 'Everything',
      type: 'bundle',
    });
    await expect(reads.contentInfo('org_1', { contentId: 'x' })).resolves.toBeNull();
    expect(listContentTitles).toHaveBeenCalledWith('org_1', {
      ids: ['evn_1'],
      type: ['course', 'download', 'community', 'event'],
    });
    expect(listContentTitles).toHaveBeenCalledWith('org_1', { ids: ['bun_1'], type: ['bundle'] });
  });

  it('asks entitlements once for the content a deleted grant opened that its person no longer holds', async () => {
    const contentLostBy = vi.fn(async () => ['crs_1']);
    const reads = notificationReads(
      deps({ entitlements: { ...base.entitlements, contentLostBy } }),
    );
    const grant = { orgUserId: 'ou_sarah', contentId: null, bundleId: 'bnd_1' };
    await expect(reads.contentLostBy('org_1', grant)).resolves.toEqual(['crs_1']);
    expect(contentLostBy).toHaveBeenCalledTimes(1);
    expect(contentLostBy).toHaveBeenCalledWith('org_1', grant);
  });

  it('reads a message that still stands', async () => {
    const reads = notificationReads(
      deps({
        chats: {
          ...base.chats,
          findMessage: async (_o, id) =>
            ({
              id,
              orgUserId: 'ou_james',
              chatId: 'cht_1',
              body: 'Hi',
              deletedAt: id === 'msg_deleted' ? new Date() : null,
            }) as never,
        },
      }),
    );
    await expect(reads.message('org_1', 'msg_1')).resolves.toEqual({
      orgUserId: 'ou_james',
      chatId: 'cht_1',
      body: 'Hi',
    });
    await expect(reads.message('org_1', 'msg_deleted')).resolves.toBeNull();
  });

  it('names the posts published in a window with one read of the authors and one of the spaces', async () => {
    const from = new Date('2026-10-29T06:00:00Z');
    const to = new Date('2026-11-05T06:00:00Z');
    const publishedBetween = vi.fn(async () => [
      { postId: 'pst_1', spaceId: 'spc_1', title: 'Hola', orgUserId: 'ou_sarah', commentCount: 2 },
      { postId: 'pst_2', spaceId: 'spc_1', title: 'Adios', orgUserId: 'ou_gone', commentCount: 0 },
      { postId: 'pst_3', spaceId: 'spc_2', title: 'Hey', orgUserId: 'ou_sarah', commentCount: 1 },
    ]);
    const displayNames = vi.fn(async () => ({ ou_sarah: 'Sarah' }));
    const lookupSpaces = vi.fn(async () => [{ id: 'spc_1', name: 'Announcements' }] as never);
    const reads = notificationReads(
      deps({
        posts: { ...base.posts, publishedBetween },
        organizations: { ...base.organizations, displayNames },
        content: { ...base.content, lookupSpaces },
      }),
    );
    await expect(reads.postsPublished('org_1', 'cmy_1', from, to)).resolves.toEqual([
      {
        postId: 'pst_1',
        spaceId: 'spc_1',
        title: 'Hola',
        authorId: 'ou_sarah',
        authorName: 'Sarah',
        spaceName: 'Announcements',
        commentCount: 2,
      },
      {
        postId: 'pst_2',
        spaceId: 'spc_1',
        title: 'Adios',
        authorId: 'ou_gone',
        authorName: 'A member',
        spaceName: 'Announcements',
        commentCount: 0,
      },
      {
        postId: 'pst_3',
        spaceId: 'spc_2',
        title: 'Hey',
        authorId: 'ou_sarah',
        authorName: 'Sarah',
        spaceName: '',
        commentCount: 1,
      },
    ]);
    expect(publishedBetween).toHaveBeenCalledWith('org_1', 'cmy_1', from, to);
    expect(displayNames).toHaveBeenCalledTimes(1);
    expect(displayNames).toHaveBeenCalledWith('org_1', ['ou_sarah', 'ou_gone', 'ou_sarah']);
    expect(lookupSpaces).toHaveBeenCalledWith('org_1', 'cmy_1');
  });

  it('keeps the community mail reads', async () => {
    const reads = notificationReads(
      deps({
        content: {
          ...base.content,
          listContentTitles: async () => [{ id: 'cmy_1', title: 'Spring', type: 'community' }],
        },
      }),
    );
    await expect(reads.communityTitle('org_1', 'cmy_1')).resolves.toBe('Spring');
    expect('recentMessageRecipients' in reads).toBe(false);
  });
});
