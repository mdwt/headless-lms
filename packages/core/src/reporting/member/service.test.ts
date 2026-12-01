import { describe, it, expect, vi } from 'vitest';
import { MemberReportServiceImpl, type MemberReportServiceParams } from './service.js';
import type { MemberReportRepository } from './index.js';
import type { ContentServicePort } from '../../content/index.js';
import { createFileUrls } from '../../assets/index.js';
import { actorWith, type OrgUserProfile } from '../../organizations/index.js';
import { NotFoundError } from '../../shared/errors.js';
import type { Actor } from '../../shared/actor.js';

const SYSTEM: Actor = actorWith({ id: 'system', orgId: 'o1', owner: true });
const stu: Actor = actorWith({ id: 'stu_1', orgId: 'o1' });
const ownerActor: Actor = actorWith({ id: 'ou_owner', orgId: 'o1', owner: true });
function person(id: string, fields: Partial<OrgUserProfile>): OrgUserProfile {
  return {
    id,
    status: 'active',
    firstName: null,
    lastName: null,
    email: null,
    image: null,
    displayName: null,
    headline: null,
    bio: null,
    imageAssetOrgId: null,
    imageAssetId: null,
    ...fields,
  };
}

const PERSONS = [
  person('ou_emma', { displayName: 'Emma', email: 'emma@example.com' }),
  person('ou_james', { firstName: 'James', lastName: 'Park', email: 'james@example.com' }),
  person('ou_oliver', { displayName: 'Oliver', email: 'oliver.emma@example.com' }),
  person('ou_sarah', {
    displayName: 'Sarah',
    email: 'sarah@example.com',
    imageAssetOrgId: 'o1',
    imageAssetId: 'ast_photo',
  }),
  person('ou_lucy', { status: 'invited', email: 'emma.lucy@invite.test' }),
];

const people: MemberReportServiceParams['people'] = {
  systemActor: () => SYSTEM,
  holders: async () => [],
  permissionsOfMany: async (_orgId, ids) =>
    new Map(ids.map((id) => [id, actorWith({ id, orgId: 'o1' }).permissions])),
  getOrgUserProfilesByIds: async (_orgId, ids) =>
    ids.flatMap((id) => PERSONS.filter((one) => one.id === id)),
  listOrgUserIds: async (_orgId, query) =>
    PERSONS.filter((one) => {
      const needle = query.search?.toLowerCase();
      const words =
        one.status === 'active'
          ? [one.displayName, one.firstName, one.lastName, one.email]
          : [one.email];
      return !needle || words.some((word) => word?.toLowerCase().includes(needle));
    }).map((one) => one.id),
};

const AT = new Date('2026-01-01T00:00:00.000Z');

function fakeRepo(): MemberReportRepository {
  return {
    directory: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
  };
}

const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
const readers: Pick<
  MemberReportServiceParams,
  'notifications' | 'titles' | 'notificationCategories' | 'notificationSettings' | 'channels'
> = {
  notifications: {
    list: async () => ({ items: [], total: 0, unreadCount: 0 }),
    get: async () => null,
    unreadCounts: async () => ({ org: 0, communities: [] }),
  },
  titles: {
    discussion: { titlesFor: async () => ({}) },
    content: { titlesFor: async () => ({}) },
  },
  notificationCategories: {
    community: { get: async () => ({ categories: [], source: 'default' }) },
    org: { get: async () => ({ categories: [], source: 'default' }) },
  },
  notificationSettings: { get: async () => [] },
  channels: { list: () => ['inApp'] },
};

const deps: Pick<
  MemberReportServiceParams,
  | 'fileUrls'
  | 'access'
  | 'people'
  | 'notifications'
  | 'titles'
  | 'notificationCategories'
  | 'notificationSettings'
  | 'channels'
> = {
  fileUrls,
  access: {
    isCommunityMember: async () => false,
    openSpaceIds: async () => [],
    listAccessibleContent: async () => [],
    openCommunityIds: async () => [],
  },
  people,
  ...readers,
};

// Full-surface ContentService fake: every member rejects or returns empty by
// default, overridable per test.
function fakeContentService(over: Partial<ContentServicePort> = {}): ContentServicePort {
  const rejectMutation = async (): Promise<never> => {
    throw new Error('not used');
  };
  return {
    findCourse: async () => null,
    createCourse: rejectMutation,
    updateCourse: rejectMutation,
    deleteCourse: rejectMutation,
    listCourseModules: async () => [],
    listCourseActivities: async () => [],
    getActivity: async () => null,
    getModule: async () => null,
    reorderModules: rejectMutation,
    createModule: rejectMutation,
    updateModule: rejectMutation,
    deleteModule: rejectMutation,
    reorderActivities: rejectMutation,
    saveActivity: rejectMutation,
    deleteActivity: rejectMutation,
    findDownload: async () => null,
    createDownload: rejectMutation,
    updateDownload: rejectMutation,
    removeDownload: rejectMutation,
    addDownloadAsset: rejectMutation,
    removeDownloadAsset: rejectMutation,
    renameDownloadAsset: rejectMutation,
    reorderDownloadAssets: rejectMutation,
    findCommunity: async () => null,
    listCommunitiesById: async () => [],
    communitiesWithDigest: async () => [],
    createCommunity: rejectMutation,
    updateCommunity: rejectMutation,
    deleteCommunity: rejectMutation,
    listSpaces: async () => [],
    getDmSettings: async () => null,
    createSpace: rejectMutation,
    updateSpace: rejectMutation,
    deleteSpace: rejectMutation,
    reorderSpaces: rejectMutation,
    setSpaceTopics: rejectMutation,
    addSpaceLink: rejectMutation,
    removeSpaceLink: rejectMutation,
    reorderSpaceLinks: rejectMutation,
    ...over,
  } as unknown as ContentServicePort;
}

// Full-surface MemberReportRepository fake.
function fakeEntitlementReader(over: Partial<MemberReportRepository> = {}): MemberReportRepository {
  return {
    directory: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    ...over,
  };
}

describe('file URLs', () => {
  it('adds the signed photo URL to each directory entry', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader({
        directory: async (_orgId, _communityId, query) => ({
          rows: ['ou_sarah', 'ou_james'],
          total: 2,
          page: query.page,
          pageSize: query.pageSize,
        }),
      }),
      content: fakeContentService({ findCommunity: async () => ({ id: 'cmy_1' }) as never }),
      fileUrls,
      people,
      access: {
        ...deps.access,
        isCommunityMember: async () => true,
        openSpaceIds: async () => [],
      },
      ...readers,
    });

    const entries = await svc.directory(
      'cmy_1',
      {
        page: 1,
        pageSize: 20,
      },
      actorWith({ id: 'ou_sarah', orgId: 'o1' }),
    );

    expect(entries).toMatchObject({ total: 2, page: 1, pageSize: 20 });
    expect(entries?.rows.map((e) => [e.orgUserId, e.displayName, e.imageUrl])).toEqual([
      ['ou_sarah', 'Sarah', fileUrls.publicImage('o1', 'ou_sarah', 'ast_photo')],
      ['ou_james', 'James Park', null],
    ]);
  });

  it('searches the directory on the names people show, never on an email', async () => {
    const directory = vi.fn(async (_o: string, _c: string, query: { people: string[] }) => ({
      rows: query.people,
      total: query.people.length,
      page: 1,
      pageSize: 20,
    }));
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader({ directory }),
      content: fakeContentService({ findCommunity: async () => ({ id: 'cmy_1' }) as never }),
      fileUrls,
      people,
      access: { ...deps.access, isCommunityMember: async () => true },
      ...readers,
    });
    const page = await svc.directory('cmy_1', { page: 1, pageSize: 20, search: 'EMMA' }, stu);
    expect(directory.mock.lastCall?.[2]).toEqual({ page: 1, pageSize: 20, people: ['ou_emma'] });
    expect(page.rows.map((row) => row.displayName)).toEqual(['Emma']);
  });

  it('names what each notification refers to and leaves out what the viewer cannot see', async () => {
    const stored = {
      orgId: 'o1',
      userId: 'usr_james',
      type: 'comment.created',
      scope: 'space' as const,
      reasons: ['post_author' as const, 'thread_participant' as const],
      matchedReason: 'post_author' as const,
      category: 'comments_on_my_posts',
      communityId: 'cmy_1',
      spaceId: 'spc_1',
      actorId: 'ou_sarah',
      display: { postTitle: 'Launch week', commenterName: 'Sarah', excerpt: 'Nice' },
      createdAt: AT,
      readAt: null,
    };
    const list = vi.fn(async () => ({
      items: [
        {
          ...stored,
          id: 'ntf_1',
          subject: { type: 'comment' as const, id: 'cmt_1' },
          parent: { type: 'post' as const, id: 'pst_seen' },
        },
        {
          ...stored,
          id: 'ntf_2',
          spaceId: 'spc_hidden',
          subject: { type: 'comment' as const, id: 'cmt_2' },
          parent: { type: 'post' as const, id: 'pst_hidden' },
        },
      ],
      total: 2,
      unreadCount: 2,
    }));
    const discussionTitles = vi.fn(async () => ({
      'comment:cmt_1': { title: 'Launch week', excerpt: 'Nice' },
      'post:pst_seen': { title: 'Launch week' },
    }));
    const contentTitles = vi.fn(async () => ({
      'community:cmy_1': { title: 'Founders' },
      'space:spc_1': { title: 'Announcements' },
    }));
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader(),
      content: fakeContentService(),
      ...deps,
      notifications: { ...deps.notifications, list },
      titles: {
        discussion: { titlesFor: discussionTitles },
        content: { titlesFor: contentTitles },
      },
    });
    const james = { ...actorWith({ id: 'ou_james', orgId: 'o1' }), userId: 'usr_james' };

    const view = await svc.notifications(
      { communityId: 'cmy_1', unread: true },
      { page: 2, pageSize: 10 },
      james,
    );

    expect(list).toHaveBeenCalledWith(
      { communityId: 'cmy_1', unread: true },
      { page: 2, pageSize: 10 },
      james,
    );
    expect(discussionTitles).toHaveBeenCalledWith(
      expect.arrayContaining([
        { type: 'comment', id: 'cmt_1' },
        { type: 'post', id: 'pst_hidden' },
      ]),
      james,
    );
    expect(view).toMatchObject({ total: 2, page: 2, pageSize: 10, unreadCount: 2 });
    expect(view.rows[0]).toEqual({
      id: 'ntf_1',
      type: 'comment.created',
      scope: 'space',
      reasons: ['post_author', 'thread_participant'],
      matchedReason: 'post_author',
      category: 'comments_on_my_posts',
      display: { postTitle: 'Launch week', commenterName: 'Sarah', excerpt: 'Nice' },
      community: { id: 'cmy_1', title: 'Founders' },
      space: { id: 'spc_1', name: 'Announcements' },
      actor: {
        orgUserId: 'ou_sarah',
        name: 'Sarah',
        imageUrl: fileUrls.publicImage('o1', 'ou_sarah', 'ast_photo'),
      },
      subject: { type: 'comment', id: 'cmt_1', excerpt: 'Nice' },
      parent: { type: 'post', id: 'pst_seen', title: 'Launch week' },
      createdAt: AT,
      readAt: null,
    });
    expect(view.rows[1]).toMatchObject({ space: null, subject: null, parent: null });
  });

  it('reads one notification in the list shape, and throws NotFoundError when it is not the person’s', async () => {
    const stored = {
      id: 'ntf_1',
      orgId: 'o1',
      userId: 'usr_james',
      type: 'access.granted',
      scope: 'org' as const,
      reasons: ['subject' as const],
      matchedReason: 'subject' as const,
      category: 'access',
      communityId: null,
      spaceId: null,
      actorId: null,
      subject: { type: 'course' as const, id: 'crs_1' },
      parent: null,
      display: { contentTitle: 'Spanish basics', contentType: 'course' },
      createdAt: AT,
      readAt: AT,
    };
    const get = vi.fn(async (id: string) => (id === 'ntf_1' ? stored : null));
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader(),
      content: fakeContentService(),
      ...deps,
      notifications: { ...deps.notifications, get },
      titles: {
        discussion: { titlesFor: async () => ({}) },
        content: { titlesFor: async () => ({ 'course:crs_1': { title: 'Spanish basics' } }) },
      },
    });
    const james = { ...actorWith({ id: 'ou_james', orgId: 'o1' }), userId: 'usr_james' };

    await expect(svc.notification('ntf_1', james)).resolves.toEqual({
      id: 'ntf_1',
      type: 'access.granted',
      scope: 'org',
      reasons: ['subject'],
      matchedReason: 'subject',
      category: 'access',
      display: { contentTitle: 'Spanish basics', contentType: 'course' },
      community: null,
      space: null,
      actor: null,
      subject: { type: 'course', id: 'crs_1', title: 'Spanish basics' },
      parent: null,
      createdAt: AT,
      readAt: AT,
    });
    expect(get).toHaveBeenCalledWith('ntf_1', james);
    await expect(svc.notification('ntf_x', james)).rejects.toThrow(NotFoundError);
  });

  it('counts unread notifications for the org and every community the person can open', async () => {
    const unreadCounts = vi.fn(async (ids: string[]) => ({
      org: 3,
      communities: ids.map((communityId) => ({ communityId, unread: 1 })),
    }));
    const openCommunityIds = vi.fn(async () => ['cmy_1', 'cmy_2']);
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader(),
      content: fakeContentService(),
      ...deps,
      access: { ...deps.access, openCommunityIds },
      notifications: { ...deps.notifications, unreadCounts },
    });
    const owner = { ...ownerActor, userId: 'usr_owner' };

    await expect(svc.notificationUnreadCounts(owner)).resolves.toEqual({
      org: 3,
      communities: [
        { communityId: 'cmy_1', unread: 1 },
        { communityId: 'cmy_2', unread: 1 },
      ],
    });
    expect(openCommunityIds).toHaveBeenCalledWith(owner);
    expect(unreadCounts).toHaveBeenCalledWith(['cmy_1', 'cmy_2'], owner);
  });
});

describe('a learner with a grant', () => {
  it('refuses the directory of a community to someone who is not a member', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContentService({ findCommunity: async () => ({ id: 'cmy_1' }) as never }),
      ...deps,
    });
    await expect(svc.directory('cmy_1', { page: 1, pageSize: 20 }, stu)).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe('directory and viewer', () => {
  it('marks team and who opens every space, resolved on the community', async () => {
    const directory = vi.fn(async () => ({
      rows: ['ou_emma', 'ou_oliver'],
      total: 2,
      page: 1,
      pageSize: 20,
    }));
    const holders = vi.fn(async () => ['ou_sarah']);
    const svc = new MemberReportServiceImpl({
      repo: { ...fakeRepo(), directory },
      content: fakeContentService({ findCommunity: async () => ({ id: 'cmy_1' }) as never }),
      ...deps,
      access: { ...deps.access, isCommunityMember: async () => true },
      people: {
        ...people,
        holders,
        permissionsOfMany: async (_o, ids) =>
          new Map(
            ids.map((id) => [
              id,
              (id === 'ou_emma'
                ? actorWith({
                    id,
                    orgId: 'o1',
                    content: { cmy_1: ['communities:moderate'] },
                    contentRoles: { cmy_1: { key: 'moderator', name: 'Moderator', team: true } },
                  })
                : actorWith({ id, orgId: 'o1' })
              ).permissions,
            ]),
          ),
      },
    });
    const page = await svc.directory('cmy_1', { page: 1, pageSize: 20 }, stu);
    expect(holders).toHaveBeenCalledWith('o1', 'communities:read', 'cmy_1');
    expect(directory).toHaveBeenCalledWith(
      'o1',
      'cmy_1',
      { page: 1, pageSize: 20, people: PERSONS.map((one) => one.id) },
      ['ou_sarah'],
    );
    expect(page?.rows.map((r) => [r.orgUserId, r.team, r.roleName, r.opensEverySpace])).toEqual([
      ['ou_emma', true, 'Moderator', true],
      ['ou_oliver', false, null, false],
    ]);
  });

  it("names the viewer's org role and the permissions they hold", () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContentService(),
      ...deps,
    });
    const james = actorWith({ id: 'ou_james', orgId: 'o1', content: { c1: ['courses:write'] } });
    expect(svc.viewer(james)).toEqual({
      orgUserId: 'ou_james',
      orgRole: { key: 'member', name: 'Member' },
      permissions: ['courses:read', 'courses:write'],
      orgPermissions: [],
    });
  });
});
