import { describe, it, expect, vi } from 'vitest';
import { MemberReportServiceImpl, type MemberReportServiceParams } from './service.js';
import type { MemberReportRepository } from './index.js';
import type {
  Activity,
  ActivityView,
  ContentServicePort,
  Course,
  DownloadFile,
  Module,
  SpaceDetail,
  SpaceView,
} from '../../content/index.js';
import type { SpaceMember } from '../../entitlements/index.js';
import type { ProgressRecord, ProgressService } from '../../progress/index.js';
import { createFileUrls } from '../../assets/index.js';
import { actorWith, type OrgUserProfile } from '../../organizations/index.js';
import { NotFoundError } from '../../shared/errors.js';
import type { Actor } from '../../shared/actor.js';

const SYSTEM: Actor = actorWith({ id: 'system', orgId: 'o1', owner: true });
const stu: Actor = actorWith({ id: 'stu_1', orgId: 'o1' });
const ownerActor: Actor = actorWith({ id: 'ou_owner', orgId: 'o1', owner: true });
const modActor: Actor = actorWith({
  id: 'ou_mod',
  orgId: 'o1',
  content: { cmy_1: ['communities:moderate'] },
});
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

function fakeProgress(records: ProgressRecord[]): ProgressService {
  return {
    report: async () => records[0]!,
    get: async (_orgId, target) =>
      records.find((r) => r.targetType === target.targetType && r.targetId === target.targetId) ??
      null,
    listByTargets: async (_orgId, _orgUserId, targetIds) =>
      records.filter((r) => r.targetType === 'activity' && targetIds.includes(r.targetId)),
    recountCourse: async () => {},
  };
}

function progressRecord(
  partial: Partial<ProgressRecord> & Pick<ProgressRecord, 'targetType' | 'targetId'>,
): ProgressRecord {
  return {
    id: `p_${partial.targetId}`,
    orgId: 'o1',
    orgUserId: 'stu_1',
    startedAt: new Date('2026-07-23T09:00:00Z'),
    position: null,
    completedAt: null,
    completedActivities: null,
    lastActivityAt: null,
    createdAt: new Date('2026-07-23T09:00:00Z'),
    updatedAt: new Date('2026-07-23T09:00:00Z'),
    ...partial,
  };
}

function course(id: string, status: 'draft' | 'published' = 'published'): Course {
  return {
    orgId: 'o1',
    id,
    type: 'course',
    title: `C ${id}`,
    slug: id,
    description: '',
    status,
    category: '',
    thumbnailAssetId: null,
    settings: { transcriptDownloads: false },
    createdAt: AT,
    updatedAt: AT,
  };
}

function activity(id: string, seq: number, settings: unknown = {}): Activity {
  return {
    orgId: 'o1',
    id,
    moduleId: 'm1',
    courseId: 'c1',
    seq,
    settings: settings as Activity['settings'],
    createdAt: AT,
    updatedAt: AT,
  };
}

function fakeRepo(): MemberReportRepository {
  return {
    directory: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    courses: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    summary: async () => ({
      courses: { notStarted: 0, inProgress: 0, completed: 0 },
      lessons: { completed: 0 },
    }),
    downloads: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    spaceMemberCounts: async () => ({}),
    eventAttendees: async () => ({ rows: [], total: 0, page: 1, pageSize: 10 }),
    eventFiles: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    eventFaces: async () => ({}),
    directEventGrants: async () => [],
    events: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
  };
}

function grantedAccess(grants: { orgId: string; contentId: string }[]) {
  return {
    ...deps.access,
    hasAccess: async (orgId: string, _s: string, contentId: string) =>
      grants.some((g) => g.orgId === orgId && g.contentId === contentId),
    listAccessibleContent: async (orgId: string) =>
      grants.filter((g) => g.orgId === orgId).map((g) => g.contentId),
  };
}

function fakeContent(
  courses: Record<string, Course>,
  modules: Record<string, Module[]>,
  activities: Record<string, Activity[]> = {},
): ContentServicePort {
  return {
    findCourse: async (id: string) => courses[id] ?? null,
    listCourseModules: async (courseId: string) => modules[courseId] ?? [],
    listCourseActivities: async (courseId: string) => activities[courseId] ?? [],
    listCourseActivityViews: async (courseId: string) =>
      (activities[courseId] ?? []).map((a) => ({ ...a, assetUrls: {} })),
  } as unknown as ContentServicePort;
}

const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
const files = {
  fileLinks: async (_orgId: string, asked: readonly { assetId: string; saveAs?: string }[]) =>
    Object.fromEntries(
      asked.map((file) => [file.assetId, `https://files.test/${file.assetId}/${file.saveAs}`]),
    ),
};
const COMMUNITY_APP = {
  orgId: 'org_1',
  id: 'app_1',
  name: 'Club',
  slug: 'club',
  domain: 'https://app.test',
  courses: true,
  community: true,
};

const readers: Pick<
  MemberReportServiceParams,
  | 'notifications'
  | 'titles'
  | 'subscriptions'
  | 'notificationCategories'
  | 'notificationSettings'
  | 'channels'
  | 'apps'
  | 'files'
> = {
  apps: { of: async () => [COMMUNITY_APP] },
  files,
  notifications: {
    list: async () => ({ items: [], total: 0 }),
    get: async () => null,
    unreadCounts: async () => ({ unread: 0, org: 0, communities: [] }),
  },
  titles: {
    discussion: { titlesFor: async () => ({}) },
    content: { titlesFor: async () => ({}) },
  },
  subscriptions: { viewerSubscriptions: async () => ({}) },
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
  | 'subscriptions'
  | 'notificationCategories'
  | 'notificationSettings'
  | 'channels'
  | 'apps'
  | 'files'
> = {
  fileUrls,
  access: {
    isCommunityMember: async () => false,
    openSpaceIds: async () => [],
    spaceStandings: async () => ({}),
    hasAccess: async () => false,
    listAccessibleContent: async () => [],
    openCommunityIds: async () => [],
    opensEverySpace: async () => false,
    everySpaceOpeners: async () => [],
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
    listCourses: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    findCourse: async () => null,
    createCourse: rejectMutation,
    updateCourse: rejectMutation,
    patchCourseSettings: rejectMutation,
    deleteCourse: rejectMutation,
    listCourseModules: async () => [],
    listCourseActivities: async () => [],
    listCourseActivityViews: async () => [],
    listCourseActivityAssets: async () => [],
    getActivity: async () => null,
    getModule: async () => null,
    reorderModules: rejectMutation,
    createModule: rejectMutation,
    updateModule: rejectMutation,
    deleteModule: rejectMutation,
    reorderActivities: rejectMutation,
    saveActivity: rejectMutation,
    deleteActivity: rejectMutation,
    listDownloads: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    findDownload: async () => null,
    createDownload: rejectMutation,
    updateDownload: rejectMutation,
    removeDownload: rejectMutation,
    listDownloadAssets: async () => [],
    addDownloadAsset: rejectMutation,
    removeDownloadAsset: rejectMutation,
    renameDownloadAsset: rejectMutation,
    reorderDownloadAssets: rejectMutation,
    listCommunities: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    findCommunity: async () => null,
    listCommunitiesById: async () => [],
    communitiesWithDigest: async () => [],
    createCommunity: rejectMutation,
    updateCommunity: rejectMutation,
    publishCommunity: rejectMutation,
    unpublishCommunity: rejectMutation,
    deleteCommunity: rejectMutation,
    patchCommunitySettings: rejectMutation,
    getSpace: async () => null,
    getCommunitySpace: async () => null,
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
    courses: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    summary: async () => ({
      courses: { notStarted: 0, inProgress: 0, completed: 0 },
      lessons: { completed: 0 },
    }),
    downloads: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    spaceMemberCounts: async () => ({}),
    eventAttendees: async () => ({ rows: [], total: 0, page: 1, pageSize: 10 }),
    eventFiles: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    eventFaces: async () => ({}),
    directEventGrants: async () => [],
    events: async () => ({ rows: [], total: 0, page: 1, pageSize: 20 }),
    ...over,
  };
}

describe('MemberReportServiceImpl', () => {
  const counts = (total: number, completed: number, inProgress: number) => ({
    totalActivities: total,
    completedActivities: completed,
    inProgressActivities: inProgress,
  });

  it("pages the student's courses in the repository's order, each with its lesson counts", async () => {
    const asked: unknown[][] = [];
    const found: unknown[][] = [];
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader({
        courses: async (...args) => {
          asked.push(args);
          return {
            rows: [
              { id: 'c2', ...counts(4, 2, 1) },
              { id: 'c1', ...counts(3, 0, 0) },
            ],
            total: 7,
            page: 2,
            pageSize: 2,
          };
        },
      }),
      content: fakeContentService({
        findCourses: async (ids, actor) => {
          found.push([ids, actor]);
          return [
            { ...course('c1'), thumbnailUrl: null },
            { ...course('c2'), thumbnailUrl: null },
          ];
        },
      }),
      progress: fakeProgress([]),
      ...deps,
    });
    const query = {
      page: 2,
      pageSize: 2,
      sort: 'title' as const,
      progress: 'in_progress' as const,
    };
    const page = await svc.listCourses(query, stu);
    expect(asked).toEqual([['o1', stu.id, query]]);
    expect(found).toEqual([[['c2', 'c1'], SYSTEM]]);
    expect({ ...page, rows: undefined }).toEqual({
      rows: undefined,
      total: 7,
      page: 2,
      pageSize: 2,
    });
    expect(
      page.rows.map(({ id, totalActivities, completedActivities, inProgressActivities }) => ({
        id,
        totalActivities,
        completedActivities,
        inProgressActivities,
      })),
    ).toEqual([
      { id: 'c2', ...counts(4, 2, 1) },
      { id: 'c1', ...counts(3, 0, 0) },
    ]);
  });

  it('leaves out a course the content read no longer finds', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader({
        courses: async () => ({
          rows: [
            { id: 'c1', ...counts(1, 0, 0) },
            { id: 'c_gone', ...counts(1, 0, 0) },
          ],
          total: 2,
          page: 1,
          pageSize: 20,
        }),
      }),
      content: fakeContentService({
        findCourses: async () => [{ ...course('c1'), thumbnailUrl: null }],
      }),
      progress: fakeProgress([]),
      ...deps,
    });
    const page = await svc.listCourses({ page: 1, pageSize: 20 }, stu);
    expect(page.rows.map((row) => row.id)).toEqual(['c1']);
  });

  it('throws NotFoundError for a course the student is not enrolled in', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContent({ c1: course('c1') }, {}),
      progress: fakeProgress([]),
      ...deps,
      access: grantedAccess([{ orgId: 'o1', contentId: 'c1' }]),
    });
    await expect(svc.getCourse('cX', stu)).rejects.toThrow(NotFoundError);
    await expect(svc.getCourseOutline('cX', ['title'], stu)).rejects.toThrow(NotFoundError);
    await expect(svc.getCourseActivity('cX', 'a1', stu)).rejects.toThrow(NotFoundError);
  });

  it('does not open a course enrolled in another org', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContent({ c1: course('c1') }, {}),
      progress: fakeProgress([]),
      ...deps,
      access: grantedAccess([{ orgId: 'o2', contentId: 'c1' }]),
    });
    await expect(svc.getCourse('c1', stu)).rejects.toThrow(NotFoundError);
  });

  it("pages the student's downloads in the repository's order, each with its file count", async () => {
    const asked: unknown[][] = [];
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader({
        downloads: async (...args) => {
          asked.push(args);
          return {
            rows: [
              { id: 'd2', fileCount: 0 },
              { id: 'd1', fileCount: 3 },
              { id: 'd_gone', fileCount: 1 },
            ],
            total: 3,
            page: 1,
            pageSize: 20,
          };
        },
      }),
      content: fakeContentService({
        findDownloads: async (ids) =>
          ids.flatMap((id) => (id === 'd_gone' ? [] : [{ id, status: 'published' } as never])),
      }),
      progress: fakeProgress([]),
      ...deps,
    });
    const query = { page: 1, pageSize: 20, search: 'recipe' };
    const page = await svc.listDownloads(query, stu);
    expect(asked).toEqual([['o1', stu.id, query]]);
    expect(page.total).toBe(3);
    expect(page.rows.map(({ id, fileCount }) => ({ id, fileCount }))).toEqual([
      { id: 'd2', fileCount: 0 },
      { id: 'd1', fileCount: 3 },
    ]);
  });
});

describe('MemberReportServiceImpl.summary', () => {
  it("counts the caller's courses by their progress on each and the lessons they completed", async () => {
    const asked: unknown[][] = [];
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader({
        summary: async (...args) => {
          asked.push(args);
          return {
            courses: { notStarted: 3, inProgress: 2, completed: 1 },
            lessons: { completed: 14 },
          };
        },
      }),
      content: fakeContentService(),
      progress: fakeProgress([]),
      ...deps,
    });
    expect(await svc.summary(stu)).toEqual({
      courses: { notStarted: 3, inProgress: 2, completed: 1 },
      lessons: { completed: 14 },
    });
    expect(asked).toEqual([['o1', stu.id]]);
  });
});

describe('MemberReportServiceImpl.getCourseOutline', () => {
  const module = (id: string, seq: number, activities: Activity[]) => ({
    orgId: 'o1',
    id,
    courseId: 'c1',
    title: id,
    seq,
    createdAt: AT,
    updatedAt: AT,
    activities,
  });
  const outline = [
    module('m1', 0, [
      activity('a1', 0, { title: 'Centring', published: true }),
      activity('a2', 1, { title: 'Glaze', published: false }),
      activity('a3', 2, null),
    ]),
    module('m2', 1, [activity('a4', 0, ['title']), activity('a5', 1, { title: 'Firing' })]),
    module('m3', 2, []),
  ];

  it('keeps the published lessons with the settings keys asked for, asking content for published too', async () => {
    const asked: unknown[][] = [];
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContentService({
        findCourse: async () => ({ ...course('c1'), thumbnailUrl: null }),
        getCourseOutline: async (...args) => {
          asked.push(args);
          return outline;
        },
      }),
      progress: fakeProgress([]),
      ...deps,
      access: grantedAccess([{ orgId: 'o1', contentId: 'c1' }]),
    });
    const modules = await svc.getCourseOutline('c1', ['title'], stu);
    expect(asked).toEqual([['c1', ['title', 'published'], SYSTEM]]);
    expect(modules.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    expect(modules.map((m) => m.activities.map((a) => [a.id, a.settings]))).toEqual([
      [
        ['a1', { title: 'Centring' }],
        ['a3', null],
      ],
      [
        ['a4', null],
        ['a5', { title: 'Firing' }],
      ],
      [],
    ]);
  });

  it('returns published when asked for', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContentService({
        findCourse: async () => ({ ...course('c1'), thumbnailUrl: null }),
        getCourseOutline: async (_courseId, keys) => {
          expect(keys).toEqual(['published', 'title']);
          return outline;
        },
      }),
      progress: fakeProgress([]),
      ...deps,
      access: grantedAccess([{ orgId: 'o1', contentId: 'c1' }]),
    });
    const [first] = await svc.getCourseOutline('c1', ['published', 'title'], stu);
    expect(first!.activities[0]!.settings).toEqual({ title: 'Centring', published: true });
  });
});

// One module: a1 + a2 published, a3 a draft.
const progressModules: Module[] = [
  { orgId: 'o1', id: 'm1', courseId: 'c1', title: 'M1', seq: 0, createdAt: AT, updatedAt: AT },
];
const progressActivities: Activity[] = [
  activity('a1', 0),
  activity('a2', 1),
  activity('a3', 2, { published: false }),
];

describe('MemberReportServiceImpl.courseProgress', () => {
  it('throws NotFoundError when the student is not enrolled', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContent(
        { c1: course('c1') },
        { c1: progressModules },
        { c1: progressActivities },
      ),
      progress: fakeProgress([]),
      ...deps,
      access: grantedAccess([]),
    });
    await expect(svc.courseProgress('c1', stu)).rejects.toThrow(NotFoundError);
  });

  it('maps records to statuses and derives percent from published activities only', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContent(
        { c1: course('c1') },
        { c1: progressModules },
        { c1: progressActivities },
      ),
      progress: fakeProgress([
        progressRecord({
          targetType: 'activity',
          targetId: 'a1',
          completedAt: new Date('2026-07-23T09:30:00Z'),
        }),
        progressRecord({ targetType: 'activity', targetId: 'a2' }),
        progressRecord({
          targetType: 'activity',
          targetId: 'a3',
          completedAt: new Date('2026-07-23T09:31:00Z'),
        }),
      ]),
      ...deps,
      access: grantedAccess([{ orgId: 'o1', contentId: 'c1' }]),
    });
    const view = await svc.courseProgress('c1', stu);
    // a3 is a draft — absent from the map and the denominator
    expect(view).toEqual({
      activities: { a1: 'completed', a2: 'in-progress' },
      percent: 50,
      completed: false,
      positions: {},
    });
  });

  it('completed reflects the course target record', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContent(
        { c1: course('c1') },
        { c1: progressModules },
        { c1: progressActivities },
      ),
      progress: fakeProgress([
        progressRecord({
          targetType: 'activity',
          targetId: 'a1',
          completedAt: new Date('2026-07-23T09:30:00Z'),
        }),
        progressRecord({
          targetType: 'activity',
          targetId: 'a2',
          completedAt: new Date('2026-07-23T09:32:00Z'),
        }),
        progressRecord({
          targetType: 'course',
          targetId: 'c1',
          completedAt: new Date('2026-07-23T09:32:00Z'),
        }),
      ]),
      ...deps,
      access: grantedAccess([{ orgId: 'o1', contentId: 'c1' }]),
    });
    const view = await svc.courseProgress('c1', stu);
    expect(view).toMatchObject({ percent: 100, completed: true });
  });

  it('includes stored positions keyed by activity, omitting recordless activities', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContent(
        { c1: course('c1') },
        { c1: progressModules },
        { c1: progressActivities },
      ),
      progress: fakeProgress([
        progressRecord({
          targetType: 'activity',
          targetId: 'a1',
          position: { vid_1: { seconds: 612, furthest: 700, duration: 1475 } },
        }),
        progressRecord({ targetType: 'activity', targetId: 'a2' }),
      ]),
      ...deps,
      access: grantedAccess([{ orgId: 'o1', contentId: 'c1' }]),
    });
    const view = await svc.courseProgress('c1', stu);
    expect(view?.positions).toEqual({
      a1: { vid_1: { seconds: 612, furthest: 700, duration: 1475 } },
    });
  });
});

describe('file URLs', () => {
  it('serves one published lesson of an enrolled course with its file links', async () => {
    const views: Record<string, ActivityView> = {
      a1: { ...activity('a1', 0), assetUrls: { ast_video: 'https://signed/ast_video' } },
      a2: { ...activity('a2', 1, { published: false }), assetUrls: {} },
    };
    const asked: unknown[][] = [];
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader(),
      content: fakeContentService({
        findCourse: async () => ({ ...course('c1'), thumbnailUrl: null }),
        getActivityView: async (courseId, activityId, actor) => {
          asked.push([courseId, activityId, actor]);
          const view = views[activityId];
          if (!view) {
            throw new NotFoundError('Activity', activityId);
          }
          return view;
        },
      }),
      progress: fakeProgress([]),
      ...deps,
      access: grantedAccess([{ orgId: 'o1', contentId: 'c1' }]),
    });

    expect(await svc.getCourseActivity('c1', 'a1', stu)).toEqual(views.a1);
    expect(asked).toEqual([['c1', 'a1', SYSTEM]]);
    await expect(svc.getCourseActivity('c1', 'a2', stu)).rejects.toThrow(NotFoundError);
    await expect(svc.getCourseActivity('c1', 'a9', stu)).rejects.toThrow(NotFoundError);
  });

  it('serves no lesson of a course the student is not enrolled in', async () => {
    const getActivityView = vi.fn();
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader(),
      content: fakeContentService({ getActivityView }),
      progress: fakeProgress([]),
      ...deps,
    });

    await expect(svc.getCourseActivity('c1', 'a1', stu)).rejects.toThrow(NotFoundError);
    expect(getActivityView).not.toHaveBeenCalled();
  });

  it('serves an entitled download with the files content signed', async () => {
    const download = { id: 'd1', status: 'published', thumbnailUrl: null } as never;
    const files: DownloadFile[] = [
      {
        orgId: 'o1',
        id: 'da1',
        downloadId: 'd1',
        assetId: 'a1',
        seq: 0,
        displayName: 'Chapter One',
        filename: 'Chapter One',
        contentType: 'application/pdf',
        size: 10,
        url: 'https://signed/a1',
        createdAt: AT,
        updatedAt: AT,
      },
    ];
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader(),
      content: fakeContentService({
        findDownload: async () => download,
        listDownloadAssets: async () => files,
      }),
      progress: fakeProgress([]),
      ...deps,
      access: grantedAccess([{ orgId: 'o1', contentId: 'd1' }]),
    });

    expect(await svc.getDownload('d1', stu)).toEqual({ download, assets: files });
  });

  it('serves no download the student is not entitled to', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader(),
      content: fakeContentService({ findDownload: async () => ({ status: 'published' }) as never }),
      progress: fakeProgress([]),
      ...deps,
    });

    await expect(svc.getDownload('d1', stu)).rejects.toThrow(NotFoundError);
  });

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
      progress: fakeProgress([]),
      fileUrls,
      people,
      access: {
        ...deps.access,
        isCommunityMember: async () => true,
        openSpaceIds: async () => [],
        spaceStandings: async () => ({}),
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
      progress: fakeProgress([]),
      fileUrls,
      people,
      access: { ...deps.access, isCommunityMember: async () => true },
      ...readers,
    });
    const page = await svc.directory('cmy_1', { page: 1, pageSize: 20, search: 'EMMA' }, stu);
    expect(directory.mock.lastCall?.[2]).toEqual({ page: 1, pageSize: 20, people: ['ou_emma'] });
    expect(page.rows.map((row) => row.displayName)).toEqual(['Emma']);
  });

  it('orders the directory by the names people show, both ways', async () => {
    const listOrgUserIds = vi.fn(async () => ['ou_b', 'ou_a']);
    const directory = vi.fn(async (_o: string, _c: string, query: { people: string[] }) => ({
      rows: query.people,
      total: query.people.length,
      page: 1,
      pageSize: 20,
    }));
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader({ directory }),
      content: fakeContentService({ findCommunity: async () => ({ id: 'cmy_1' }) as never }),
      progress: fakeProgress([]),
      fileUrls,
      people: { ...people, listOrgUserIds },
      access: { ...deps.access, isCommunityMember: async () => true },
      ...readers,
    });
    await svc.directory('cmy_1', { page: 1, pageSize: 20, sort: '-name' }, stu);
    expect(listOrgUserIds).toHaveBeenLastCalledWith('o1', {
      search: undefined,
      sort: '-displayName',
    });
    expect(directory.mock.lastCall?.[2]).toMatchObject({ people: ['ou_b', 'ou_a'] });
    await svc.directory('cmy_1', { page: 1, pageSize: 20 }, stu);
    expect(listOrgUserIds).toHaveBeenLastCalledWith('o1', {
      search: undefined,
      sort: 'displayName',
    });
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
      progress: fakeProgress([]),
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
    expect(view).toEqual(expect.objectContaining({ total: 2, page: 2, pageSize: 10 }));
    expect(view).not.toHaveProperty('unreadCount');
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
      progress: fakeProgress([]),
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
    const unreadCounts = vi.fn(async (_filter: object, ids: string[]) => ({
      unread: 5,
      org: 3,
      communities: ids.map((communityId) => ({ communityId, unread: 1 })),
    }));
    const openCommunityIds = vi.fn(async () => ['cmy_1', 'cmy_2']);
    const svc = new MemberReportServiceImpl({
      repo: fakeEntitlementReader(),
      content: fakeContentService(),
      progress: fakeProgress([]),
      ...deps,
      access: { ...deps.access, openCommunityIds },
      notifications: { ...deps.notifications, unreadCounts },
    });
    const owner = { ...ownerActor, userId: 'usr_owner' };

    await expect(svc.notificationUnreadCounts({}, owner)).resolves.toEqual({
      unread: 5,
      org: 3,
      communities: [
        { communityId: 'cmy_1', unread: 1 },
        { communityId: 'cmy_2', unread: 1 },
      ],
    });
    expect(openCommunityIds).toHaveBeenCalledWith(owner);
    expect(unreadCounts).toHaveBeenCalledWith({}, ['cmy_1', 'cmy_2'], owner);
    const tab = { communityId: 'cmy_1', includeOrg: true, category: ['mentions'] };
    await svc.notificationUnreadCounts(tab, owner);
    expect(unreadCounts).toHaveBeenLastCalledWith(tab, ['cmy_1', 'cmy_2'], owner);
  });
});

describe('community home', () => {
  const student = stu;
  const moderator = modActor;
  const owner = ownerActor;
  const everySpace = (actor: Actor) =>
    actor.permissions.has('communities:read', 'cmy_1') ||
    actor.permissions.has('communities:moderate', 'cmy_1');
  const settings = { comments: true, reactions: true, requireReview: false };
  let communityStatus: 'draft' | 'published' = 'published';
  const topic = (spaceId: string) => ({
    orgId: 'o1',
    id: `top_${spaceId}`,
    spaceId,
    name: 'Wins',
    seq: 0,
    createdAt: AT,
    updatedAt: AT,
  });
  const space = (
    id: string,
    accessRule: SpaceDetail['accessRule'],
    over: Partial<SpaceView> = {},
  ): SpaceView => ({
    orgId: 'o1',
    id,
    communityId: 'cmy_1',
    name: `Space ${id}`,
    description: `About ${id}`,
    seq: 0,
    accessRule,
    capacity: null,
    settings,
    coverAssetId: null,
    backgroundAssetId: null,
    iconAssetId: null,
    coverUrl: null,
    backgroundUrl: null,
    iconUrl: null,
    topics: [topic(id)],
    links: [],
    createdAt: AT,
    updatedAt: AT,
    ...over,
  });
  const link = (spaceId: string, contentId: string) => ({
    orgId: 'o1',
    id: `lnk_${contentId}`,
    spaceId,
    contentId,
    seq: 0,
    type: contentId.startsWith('d') ? ('download' as const) : ('course' as const),
    title: contentId,
    createdAt: AT,
    updatedAt: AT,
  });
  const spaces = [
    space('spc_all', 'all_members', {
      links: [link('spc_all', 'c1'), link('spc_all', 'c_draft'), link('spc_all', 'd_draft')],
    }),
    space('spc_request', 'by_request', {
      iconAssetId: 'ast_icon',
      iconUrl: 'https://cdn.test/public/o1/spc_request/ast_icon',
    }),
    space('spc_secret', 'by_invite'),
    space('spc_invited', 'by_invite'),
    space('spc_joined', 'by_invite'),
  ];
  const build = (
    standings: Record<string, SpaceMember['status']> = {},
    muted: Record<string, { state: 'muted'; mutedUntil: Date | null }> = {},
  ) =>
    new MemberReportServiceImpl({
      repo: fakeEntitlementReader({ spaceMemberCounts: async () => ({ spc_request: 4 }) }),
      content: fakeContentService({
        findCommunity: async (id) =>
          id === 'cmy_1'
            ? ({
                id,
                title: 'Founders',
                description: '',
                thumbnailUrl: null,
                status: communityStatus,
                settings: { dm: {} },
              } as never)
            : null,
        listSpaces: async () => spaces,
        getSpace: async (id) => spaces.find((row) => row.id === id) ?? null,
        findCourse: async (id) =>
          id === 'c1' || id === 'c_draft'
            ? { ...course(id, id === 'c1' ? 'published' : 'draft'), thumbnailUrl: null }
            : null,
        findDownload: async (id) =>
          id === 'd_draft' ? ({ id, title: 'Draft pack', status: 'draft' } as never) : null,
      }),
      progress: fakeProgress([]),
      ...deps,
      subscriptions: {
        viewerSubscriptions: async (_o, orgUserId, itemType, itemIds) =>
          orgUserId === student.id && itemType === 'space'
            ? Object.fromEntries(itemIds.flatMap((id) => (muted[id] ? [[id, muted[id]]] : [])))
            : {},
      },
      access: {
        ...deps.access,
        isCommunityMember: async () => true,
        opensEverySpace: async (actor) => everySpace(actor),
        openSpaceIds: async (_c, actor) =>
          !everySpace(actor)
            ? spaces
                .filter((row) => row.accessRule === 'all_members' || standings[row.id] === 'active')
                .map((row) => row.id)
            : spaces.map((row) => row.id),
        spaceStandings: async (_c, actor) => (everySpace(actor) ? {} : standings),
      },
    });

  it("shows a space's images in a published community, and in a draft one only with communities:read", async () => {
    const svc = build();
    const iconUrl = 'https://cdn.test/public/o1/spc_request/ast_icon';
    const icon = async (actor: Actor) =>
      (await svc.communityHome('cmy_1', actor)).spaces.find((row) => row.id === 'spc_request')
        ?.iconUrl;
    expect(await icon(student)).toBe(iconUrl);
    communityStatus = 'draft';
    try {
      expect(await icon(student)).toBeNull();
      expect((await svc.communitySpace('cmy_1', 'spc_request', student)).iconUrl).toBeNull();
      expect(await icon(owner)).toBe(iconUrl);
    } finally {
      communityStatus = 'published';
    }
  });

  it('hides an uninvited by-invite space and locks a space the member cannot open', async () => {
    const svc = build({ spc_invited: 'invited', spc_joined: 'active' });
    const home = await svc.communityHome('cmy_1', student);
    expect(home?.spaces.map((row) => row.id)).toEqual([
      'spc_all',
      'spc_request',
      'spc_invited',
      'spc_joined',
    ]);
    const byId = new Map(home!.spaces.map((row) => [row.id, row]));
    expect(byId.get('spc_request')).toEqual({
      id: 'spc_request',
      name: 'Space spc_request',
      memberCount: 4,
      accessRule: 'by_request',
      standing: 'none',
      coverUrl: null,
      backgroundUrl: null,
      iconUrl: 'https://cdn.test/public/o1/spc_request/ast_icon',
      locked: true,
    });
    expect(byId.get('spc_invited')).toEqual({
      id: 'spc_invited',
      name: 'Space spc_invited',
      memberCount: 0,
      accessRule: 'by_invite',
      standing: 'invited',
      coverUrl: null,
      backgroundUrl: null,
      iconUrl: null,
      locked: true,
    });
    expect(byId.get('spc_joined')).toMatchObject({
      locked: false,
      standing: 'member',
      description: 'About spc_joined',
      topics: [{ id: 'top_spc_joined', name: 'Wins' }],
    });
  });

  it('carries your mute on each space you can open and leaves it off a locked one', async () => {
    const until = new Date('2030-01-01T00:00:00Z');
    const svc = build(
      {},
      {
        spc_all: { state: 'muted', mutedUntil: until },
        spc_request: { state: 'muted', mutedUntil: null },
      },
    );
    const home = await svc.communityHome('cmy_1', student);
    const byId = new Map(home!.spaces.map((row) => [row.id, row]));
    expect(byId.get('spc_all')).toMatchObject({
      locked: false,
      subscription: { state: 'muted', mutedUntil: until },
    });
    expect(byId.get('spc_request')).not.toHaveProperty('subscription');
    expect(await svc.communitySpace('cmy_1', 'spc_all', moderator)).toMatchObject({
      subscription: null,
    });
  });

  it('serves a locked space by id as its landing view and a hidden one as missing', async () => {
    const svc = build({ spc_invited: 'invited', spc_secret: 'revoked' });
    await expect(svc.communitySpace('cmy_1', 'spc_secret', student)).rejects.toThrow(NotFoundError);
    await expect(svc.communitySpace('cmy_1', 'spc_missing', student)).rejects.toThrow(
      NotFoundError,
    );
    const locked = await svc.communitySpace('cmy_1', 'spc_request', student);
    expect(locked).toMatchObject({ locked: true });
    expect(locked).not.toHaveProperty('description');
    expect(locked).not.toHaveProperty('topics');
    expect(locked).not.toHaveProperty('links');
    expect(locked).not.toHaveProperty('settings');
    expect(await svc.communitySpace('cmy_1', 'spc_invited', student)).toMatchObject({
      locked: true,
      standing: 'invited',
    });
  });

  it('shows every space unlocked to a moderator and to staff', async () => {
    const svc = build();
    for (const actor of [moderator, owner]) {
      const home = await svc.communityHome('cmy_1', actor);
      expect(home?.spaces.map((row) => [row.id, row.locked])).toEqual(
        spaces.map((row) => [row.id, false]),
      );
    }
  });

  it('leaves out links to unpublished content for members, but not for staff', async () => {
    const svc = build();
    const linked = async (actor: Actor) => {
      const view = await svc.communitySpace('cmy_1', 'spc_all', actor);
      return view && !view.locked ? view.links.map((row) => row.contentId) : null;
    };
    expect(await linked(student)).toEqual(['c1']);
    expect(await linked(moderator)).toEqual(['c1']);
    expect(await linked(owner)).toEqual(['c1', 'c_draft', 'd_draft']);
  });
});

describe('read permissions open content without a grant', () => {
  const james = actorWith({
    id: 'ou_james',
    orgId: 'o1',
    content: { c1: ['courses:read'], d1: ['downloads:read'], cmy_1: ['communities:read'] },
  });
  const draftCourse = {
    ...course('c1', 'draft'),
    thumbnailAssetId: 'ast_cover',
    thumbnailUrl: null,
  };
  const build = () =>
    new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContentService({
        findCourse: async (id) => (id === 'c1' || id === 'c2' ? { ...draftCourse, id } : null),
        getCourseOutline: async () => progressModules.map((m) => ({ ...m, activities: [] })),
        findDownload: async (id) => ({ id, status: 'draft', thumbnailAssetId: 'ast_dl' }) as never,
        listDownloadAssets: async () => [],
        findCommunity: async (id) =>
          ({ id, status: 'draft', thumbnailAssetId: 'ast_cmy' }) as never,
      }),
      progress: fakeProgress([]),
      ...deps,
    });

  it('opens an unpublished course and its outline with courses:read on it', async () => {
    const svc = build();
    expect(await svc.getCourse('c1', james)).toMatchObject({ id: 'c1' });
    expect(await svc.getCourseOutline('c1', ['title'], james)).toEqual(
      progressModules.map((m) => ({ ...m, activities: [] })),
    );
    await expect(svc.getCourse('c2', james)).rejects.toThrow(NotFoundError);
    await expect(svc.getCourse('c1', stu)).rejects.toThrow(NotFoundError);
  });

  it('opens an unpublished download with downloads:read on it', async () => {
    const svc = build();
    expect(await svc.getDownload('d1', james)).toMatchObject({ download: { id: 'd1' } });
    await expect(svc.getDownload('d2', james)).rejects.toThrow(NotFoundError);
  });
});

describe('a learner with a grant', () => {
  it('opens their course and its lessons, with every content read passing the system actor', async () => {
    const seen: Actor[] = [];
    const record = <T>(actor: Actor, value: T) => {
      seen.push(actor);
      return value;
    };
    const svc = new MemberReportServiceImpl({
      content: fakeContentService({
        findCourse: async (id, actor) =>
          record(actor, id === 'c1' ? { ...course('c1'), thumbnailUrl: null } : null),
        findCourses: async (ids, actor) =>
          record(
            actor,
            ids.map((id) => ({ ...course(id), thumbnailUrl: null })),
          ),
        getCourseOutline: async (_id, _keys, actor) =>
          record(actor, [{ ...progressModules[0]!, activities: progressActivities }]),
        getActivityView: async (_courseId, activityId, actor) =>
          record(actor, {
            ...progressActivities.find((a) => a.id === activityId)!,
            assetUrls: {},
          }),
        listCourseActivities: async (_id, actor) => record(actor, progressActivities),
      }),
      progress: fakeProgress([]),
      ...deps,
      repo: fakeEntitlementReader({
        courses: async () => ({
          rows: [{ id: 'c1', totalActivities: 2, completedActivities: 0, inProgressActivities: 0 }],
          total: 1,
          page: 1,
          pageSize: 20,
        }),
      }),
      access: grantedAccess([{ orgId: 'o1', contentId: 'c1' }]),
    });
    expect((await svc.listCourses({ page: 1, pageSize: 20 }, stu)).rows.map((c) => c.id)).toEqual([
      'c1',
    ]);
    expect(await svc.getCourse('c1', stu)).toMatchObject({ id: 'c1' });
    const [module] = await svc.getCourseOutline('c1', ['title'], stu);
    expect(module!.activities.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(await svc.getCourseActivity('c1', 'a2', stu)).toMatchObject({ id: 'a2' });
    expect(await svc.courseProgress('c1', stu)).toMatchObject({ percent: 0 });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((actor) => actor === SYSTEM)).toBe(true);
  });

  it('opens their community home, with the viewer it sees there', async () => {
    const getCommunity = vi.fn(async () => ({
      id: 'cmy_1',
      title: 'Spring cohort',
      description: '',
      thumbnailUrl: null,
      status: 'published',
      settings: { dm: {} },
    }));
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContentService({
        findCommunity: getCommunity as never,
        listSpaces: async () => [],
      }),
      progress: fakeProgress([]),
      ...deps,
      access: { ...deps.access, isCommunityMember: async () => true },
    });
    const home = await svc.communityHome('cmy_1', stu);
    expect(home?.viewer).toEqual({
      permissions: [],
      opensEverySpace: false,
      team: false,
      roleName: 'Member',
      canCreateEvents: false,
    });
    expect(getCommunity).toHaveBeenCalledWith('cmy_1', SYSTEM);
    const emma = actorWith({
      id: 'ou_emma',
      orgId: 'o1',
      content: { cmy_1: ['communities:moderate'] },
      contentRoles: { cmy_1: { key: 'moderator', name: 'Moderator', team: true } },
    });
    const moderated = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContentService({
        findCommunity: getCommunity as never,
        listSpaces: async () => [],
      }),
      progress: fakeProgress([]),
      ...deps,
      access: {
        ...deps.access,
        isCommunityMember: async () => true,
        opensEverySpace: async () => true,
      },
    });
    expect((await moderated.communityHome('cmy_1', emma))?.viewer).toEqual({
      permissions: ['communities:moderate'],
      opensEverySpace: true,
      team: true,
      roleName: 'Moderator',
      canCreateEvents: false,
    });
    const tom = actorWith({ id: 'ou_tom', orgId: 'o1', org: ['events:write'] });
    expect((await moderated.communityHome('cmy_1', tom))?.viewer.canCreateEvents).toBe(true);
  });

  it('refuses a community home to someone who is not a member', async () => {
    const svc = new MemberReportServiceImpl({
      repo: fakeRepo(),
      content: fakeContentService(),
      progress: fakeProgress([]),
      ...deps,
    });
    await expect(svc.communityHome('cmy_1', stu)).rejects.toThrow(NotFoundError);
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
      progress: fakeProgress([]),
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
      progress: fakeProgress([]),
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
