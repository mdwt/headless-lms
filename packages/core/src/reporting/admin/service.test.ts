import { describe, expect, it, vi } from 'vitest';
import { actorWith } from '../../organizations/index.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors.js';
import type { OrgUserProfile } from '../../types/index.js';
import type {
  AdminReportRepository,
  CommentCountsReader,
  EntitlementOverviewRecord,
  ModerationCountsReader,
} from './ports.js';
import { AdminReportServiceImpl } from './service.js';

const PAGE = { page: 1, pageSize: 20 };

const GRANTED = new Date('2026-05-01T09:00:00Z');

function profileOf(id: string, over: Partial<OrgUserProfile> = {}): OrgUserProfile {
  return {
    id,
    status: 'active',
    firstName: `First ${id}`,
    lastName: `Last ${id}`,
    email: `${id}@example.com`,
    image: null,
    displayName: null,
    headline: null,
    bio: null,
    imageAssetOrgId: null,
    imageAssetId: null,
    ...over,
  };
}

const GRANT: EntitlementOverviewRecord = {
  orgId: 'org_1',
  id: 'e1',
  orgUserId: 's1',
  bundleId: null,
  contentId: 'c1',
  status: 'active',
  source: 'manual',
  grantedAt: GRANTED,
  expiresAt: null,
  revokedAt: null,
  createdAt: GRANTED,
  updatedAt: GRANTED,
  target: { type: 'course', id: 'c1', title: 'Title c1' },
  profile: profileOf('s1'),
};

const FILE_ROW = {
  orgId: 'org_1',
  id: 'dla_1',
  downloadId: 'dwn_1',
  assetId: 'ast_1',
  seq: 0,
  displayName: null,
  filename: 'workbook.pdf',
  contentType: 'application/pdf',
  size: 2048,
  createdAt: new Date('2026-05-01T09:00:00Z'),
  updatedAt: new Date('2026-05-01T09:00:00Z'),
};

const files = {
  fileLinks: vi.fn(async (_orgId: string, asked: readonly { assetId: string; saveAs?: string }[]) =>
    Object.fromEntries(
      asked.map((file) => [file.assetId, `https://files.test/${file.assetId}/${file.saveAs}`]),
    ),
  ),
};

function fakeRepo(): AdminReportRepository {
  return {
    overview: vi.fn(async () => ({
      publishedCourses: 0,
      draftCourses: 0,
      activeStudents: 0,
      expiringSoon: 0,
      upcomingEvents: 3,
    })),
    enrollments: vi.fn(async () => []),
    courseAnalytics: vi.fn(async () => null),
    courseEnrollments: vi.fn(async () => null),
    courseLearnerCounts: vi.fn(async () => ({ active: 3, expired: 1, revoked: 0 })),
    courseLearners: vi.fn(async () => ({ rows: [], total: 0, ...PAGE })),
    entitlements: vi.fn(async () => ({ rows: [GRANT], total: 1, ...PAGE })),
    downloadAccessCount: vi.fn(async () => 4),
    downloadFileTotals: vi.fn(async () => ({ files: 2, size: 2048 })),
    downloadFiles: vi.fn(async () => ({ rows: [FILE_ROW], total: 1, ...PAGE })),
    eventFiles: vi.fn(async () => ({
      rows: [
        {
          orgId: 'org_1',
          id: 'eva_1',
          eventId: 'evn_1',
          assetId: 'ast_1',
          seq: 0,
          displayName: null,
          filename: 'workbook.pdf',
          contentType: 'application/pdf',
          size: 2048,
          createdAt: FILE_ROW.createdAt,
          updatedAt: FILE_ROW.updatedAt,
        },
      ],
      total: 1,
      ...PAGE,
    })),
    communitySpaceCount: vi.fn(async () => 3),
    communityAccessCount: vi.fn(async () => 7),
    studentAnalytics: vi.fn(async () => null),
    communityAnalytics: vi.fn(async () => null),
    eventAnalytics: vi.fn(async () => ({
      attendees: 9,
      bySource: { self: 7, manual: 1, automation: 0, bundle: 1 },
      revoked: 1,
      grantsOverTime: [{ date: '2026-05-01', count: 8 }],
    })),
  };
}

const EVENT_STARTS = new Date('2026-05-12T16:00:00Z');

const events = {
  findEvent: vi.fn(async (id: string) =>
    id === 'evn_1' ? ({ id, startsAt: EVENT_STARTS, settings: { capacity: 20 } } as never) : null,
  ),
};

const comments: CommentCountsReader = {
  commentCounts: vi.fn(async () => ({ pending: 2, published: 5, removed: 1, reported: 1 })),
};

const QUEUE = {
  spaces: [{ spaceId: 'spc_1', pendingPosts: 2, flaggedPosts: 1, flaggedComments: 0 }],
  flaggedMessages: 4,
};

function build() {
  const repo = fakeRepo();
  const moderation: ModerationCountsReader = {
    moderationCounts: vi.fn(async (communityId, actor) =>
      actor.permissions.has('communities:moderate', communityId) ? QUEUE : null,
    ),
  };
  return {
    repo,
    moderation,
    svc: new AdminReportServiceImpl({ repo, comments, moderation, events, files }),
  };
}

describe('AdminReportService', () => {
  it('refuses every method a person can call to an actor who holds nothing', async () => {
    const { svc, repo } = build();
    const nobody = actorWith();
    const calls: [string, () => Promise<unknown>][] = [
      ['overview', () => svc.overview(nobody)],
      ['enrollments', () => svc.enrollments(30, nobody)],
      ['courseAnalytics', () => svc.courseAnalytics('crs_1', nobody)],
      ['courseEnrollments', () => svc.courseEnrollments('crs_1', 30, nobody)],
      ['courseSummary', () => svc.courseSummary('crs_1', nobody)],
      ['entitlements', () => svc.entitlements(PAGE, nobody)],
      ['downloadSummary', () => svc.downloadSummary('dwn_1', nobody)],
      ['downloadFiles', () => svc.downloadFiles('dwn_1', PAGE, nobody)],
      ['eventFiles', () => svc.eventFiles('evn_1', PAGE, nobody)],
      ['communitySummary', () => svc.communitySummary('cmy_1', nobody)],
      ['studentAnalytics', () => svc.studentAnalytics('ou_james', nobody)],
      ['communityAnalytics', () => svc.communityAnalytics('cmy_1', nobody)],
      ['eventAnalytics', () => svc.eventAnalytics('evn_1', nobody)],
    ];
    for (const [name, call] of calls) {
      await expect(call(), name).rejects.toThrow(ForbiddenError);
    }
    for (const read of Object.values(repo)) {
      expect(read).not.toHaveBeenCalled();
    }
    expect(comments.commentCounts).not.toHaveBeenCalled();
  });

  it('opens course analytics with progress:read on that course only', async () => {
    const { svc } = build();
    const james = actorWith({ content: { crs_1: ['progress:read'] } });
    await expect(svc.courseAnalytics('crs_1', james)).rejects.toThrow(NotFoundError);
    await expect(svc.courseEnrollments('crs_1', 7, james)).rejects.toThrow(NotFoundError);
    await expect(svc.courseAnalytics('crs_2', james)).rejects.toThrow(ForbiddenError);
  });

  it('opens community analytics with communities:read on that community only', async () => {
    const { svc } = build();
    const host = actorWith({ content: { cmy_1: ['communities:read'] } });
    await expect(svc.communityAnalytics('cmy_1', host)).rejects.toThrow(NotFoundError);
    await expect(svc.communityAnalytics('cmy_2', host)).rejects.toThrow(ForbiddenError);
  });

  it("counts a course's learners per grant status and its comments per status, each part only for a caller who can read it", async () => {
    const { svc, repo } = build();
    const both = actorWith({
      orgId: 'org_1',
      content: { crs_1: ['progress:read', 'courses:moderate'] },
    });
    await expect(svc.courseSummary('crs_1', both)).resolves.toEqual({
      learners: { active: 3, expired: 1, revoked: 0 },
      comments: { pending: 2, published: 5, removed: 1, reported: 1 },
    });
    expect(repo.courseLearnerCounts).toHaveBeenCalledWith('org_1', 'crs_1');
    expect(comments.commentCounts).toHaveBeenCalledWith('crs_1', both);
    const tutor = actorWith({ orgId: 'org_1', content: { crs_1: ['progress:read'] } });
    await expect(svc.courseSummary('crs_1', tutor)).resolves.toMatchObject({ comments: null });
    const moderator = actorWith({ orgId: 'org_1', content: { crs_1: ['courses:moderate'] } });
    await expect(svc.courseSummary('crs_1', moderator)).resolves.toMatchObject({
      learners: null,
    });
    await expect(svc.courseSummary('crs_2', both)).rejects.toThrow(ForbiddenError);
    vi.mocked(repo.courseLearnerCounts).mockResolvedValue(null);
    await expect(svc.courseSummary('crs_1', both)).rejects.toThrow(NotFoundError);
  });

  it("lists a course's learners only for a caller who reads the people, the grants, the course and its progress, and 404s a missing course", async () => {
    const { svc, repo } = build();
    const all = actorWith({
      orgId: 'org_1',
      org: ['people:read', 'access:read'],
      content: { crs_1: ['courses:read', 'progress:read'] },
    });
    const query = { ...PAGE, search: 'ja', status: 'active' as const, sort: '-name' as const };
    await expect(svc.courseLearners('crs_1', query, all)).resolves.toEqual({
      rows: [],
      total: 0,
      ...PAGE,
    });
    expect(repo.courseLearners).toHaveBeenCalledWith('org_1', 'crs_1', query);
    // people:read implies progress:read, so a caller with people:read always holds progress:read.
    const without = (
      org: ('people:read' | 'access:read')[],
      course: ('courses:read' | 'progress:read')[],
    ) => actorWith({ orgId: 'org_1', org, content: { crs_1: course } });
    for (const caller of [
      without(['access:read'], ['courses:read', 'progress:read']),
      without(['people:read'], ['courses:read', 'progress:read']),
      without(['people:read', 'access:read'], ['progress:read']),
    ]) {
      await expect(svc.courseLearners('crs_1', PAGE, caller)).rejects.toThrow(ForbiddenError);
    }
    await expect(svc.courseLearners('crs_2', PAGE, all)).rejects.toThrow(ForbiddenError);
    expect(repo.courseLearners).toHaveBeenCalledTimes(1);
    vi.mocked(repo.courseLearners).mockResolvedValue(null);
    await expect(svc.courseLearners('crs_1', PAGE, all)).rejects.toThrow(NotFoundError);
  });

  it("lists the org's grants only for a caller who reads the grants and the people", async () => {
    const { svc, repo } = build();
    for (const org of [['access:read'], ['people:read']] as const) {
      const caller = actorWith({ orgId: 'org_1', org: [...org] });
      await expect(svc.entitlements(PAGE, caller)).rejects.toThrow(ForbiddenError);
    }
    const instructor = actorWith({
      orgId: 'org_1',
      content: { crs_1: ['courses:read', 'progress:read'] },
    });
    await expect(svc.entitlements({ ...PAGE, contentId: 'crs_1' }, instructor)).rejects.toThrow(
      ForbiddenError,
    );
    expect(repo.entitlements).not.toHaveBeenCalled();
  });

  it('carries the holder and what the grant opens, the title only for a reader of the product', async () => {
    const { svc, repo } = build();
    vi.mocked(repo.entitlements).mockResolvedValue({
      rows: [
        GRANT,
        {
          ...GRANT,
          id: 'e2',
          contentId: null,
          bundleId: 'b1',
          target: { type: 'bundle', id: 'b1', title: 'Title b1' },
        },
        { ...GRANT, id: 'e3', orgUserId: 's2', profile: profileOf('s2') },
      ],
      total: 3,
      ...PAGE,
    });
    const reader = actorWith({
      orgId: 'org_1',
      org: ['access:read', 'people:read', 'courses:read', 'bundles:read'],
    });
    const page = await svc.entitlements(PAGE, reader);
    expect(page.rows.map((row) => [row.id, row.person.firstName, row.target])).toEqual([
      ['e1', 'First s1', { type: 'course', id: 'c1', title: 'Title c1' }],
      ['e2', 'First s1', { type: 'bundle', id: 'b1', title: 'Title b1' }],
      ['e3', 'First s2', { type: 'course', id: 'c1', title: 'Title c1' }],
    ]);
    expect(page.rows[0]).not.toHaveProperty('profile');
    const blind = actorWith({ orgId: 'org_1', org: ['access:read', 'people:read'] });
    expect((await svc.entitlements(PAGE, blind)).rows.map((row) => row.target.title)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('shows an invited holder by the invite email only', async () => {
    const { svc, repo } = build();
    const invited = profileOf('s1', {
      status: 'invited',
      firstName: null,
      lastName: null,
      email: 'invite@example.com',
    });
    vi.mocked(repo.entitlements).mockResolvedValue({
      rows: [{ ...GRANT, profile: invited }],
      total: 1,
      ...PAGE,
    });
    const reader = actorWith({ orgId: 'org_1', org: ['access:read', 'people:read'] });
    const [row] = (await svc.entitlements(PAGE, reader)).rows;
    expect(row?.person).toEqual({
      id: 's1',
      firstName: null,
      lastName: null,
      email: 'invite@example.com',
      image: null,
    });
  });

  it('hands search, filters and sort to the one read with the products the caller may read', async () => {
    const { svc, repo } = build();
    const reader = actorWith({
      orgId: 'org_1',
      org: ['access:read', 'people:read', 'bundles:read'],
      content: { crs_1: ['courses:read'] },
    });
    const query = {
      ...PAGE,
      search: 'emma',
      type: 'event' as const,
      sort: 'title' as const,
      status: ['active' as const],
      orgUserId: 's1',
    };
    await svc.entitlements(query, reader);
    expect(repo.entitlements).toHaveBeenCalledWith('org_1', {
      ...query,
      readable: {
        course: { org: false, content: ['crs_1'] },
        download: { org: false, content: [] },
        community: { org: false, content: [] },
        event: { org: false, content: [] },
        bundle: true,
      },
    });
  });

  it('counts the people with access to a download with access:read', async () => {
    const { svc, repo } = build();
    const reader = actorWith({ orgId: 'org_1', org: ['access:read'] });
    await expect(svc.downloadSummary('dwn_1', reader)).resolves.toEqual({
      people: 4,
      files: null,
      size: null,
    });
    expect(repo.downloadAccessCount).toHaveBeenCalledWith('org_1', 'dwn_1');
    expect(repo.downloadFileTotals).not.toHaveBeenCalled();
    vi.mocked(repo.downloadAccessCount).mockResolvedValue(null);
    await expect(svc.downloadSummary('dwn_9', reader)).rejects.toThrow(NotFoundError);
  });

  it('pages the files of a download with downloads:read, each with its signed link, and 404s an unknown one', async () => {
    const { svc, repo } = build();
    const author = actorWith({ orgId: 'org_1', content: { dwn_1: ['downloads:read'] } });
    const query = { ...PAGE, search: 'work', sort: '-size' as const };
    await expect(svc.downloadFiles('dwn_1', query, author)).resolves.toEqual({
      rows: [{ ...FILE_ROW, url: 'https://files.test/ast_1/workbook.pdf' }],
      total: 1,
      ...PAGE,
    });
    expect(repo.downloadFiles).toHaveBeenCalledWith('org_1', 'dwn_1', query);
    await expect(svc.downloadFiles('dwn_2', query, author)).rejects.toThrow(ForbiddenError);
    vi.mocked(repo.downloadFiles).mockResolvedValue(null);
    await expect(svc.downloadFiles('dwn_1', query, author)).rejects.toThrow(NotFoundError);
  });

  it('pages the files of an event with events:read and 404s an unknown event', async () => {
    const { svc, repo } = build();
    const host = actorWith({
      orgId: 'org_1',
      content: { evn_1: ['events:read'], evn_9: ['events:read'] },
    });
    const page = await svc.eventFiles('evn_1', PAGE, host);
    expect(page.rows.map((row) => row.url)).toEqual(['https://files.test/ast_1/workbook.pdf']);
    expect(repo.eventFiles).toHaveBeenCalledWith('org_1', 'evn_1', PAGE);
    await expect(svc.eventFiles('evn_9', PAGE, host)).rejects.toThrow(NotFoundError);
    await expect(svc.eventFiles('evn_2', PAGE, host)).rejects.toThrow(ForbiddenError);
  });

  it('gives a download reader its file count and size and an access reader both parts', async () => {
    const { svc, repo } = build();
    const author = actorWith({ orgId: 'org_1', content: { dwn_1: ['downloads:read'] } });
    await expect(svc.downloadSummary('dwn_1', author)).resolves.toEqual({
      people: null,
      files: 2,
      size: 2048,
    });
    expect(repo.downloadAccessCount).not.toHaveBeenCalled();
    await expect(svc.downloadSummary('dwn_2', author)).rejects.toThrow(ForbiddenError);
    const admin = actorWith({ orgId: 'org_1', org: ['access:read', 'downloads:read'] });
    await expect(svc.downloadSummary('dwn_1', admin)).resolves.toEqual({
      people: 4,
      files: 2,
      size: 2048,
    });
    vi.mocked(repo.downloadFileTotals).mockResolvedValue(null);
    await expect(svc.downloadSummary('dwn_1', author)).rejects.toThrow(NotFoundError);
  });

  it('gives a community reader the space count, an access reader the member count, and a moderator the queue counts', async () => {
    const { svc, repo, moderation } = build();
    const host = actorWith({ orgId: 'org_1', content: { cmy_1: ['communities:read'] } });
    await expect(svc.communitySummary('cmy_1', host)).resolves.toEqual({
      spaces: 3,
      members: null,
      moderation: null,
    });
    expect(repo.communitySpaceCount).toHaveBeenCalledWith('org_1', 'cmy_1');
    expect(repo.communityAccessCount).not.toHaveBeenCalled();
    const granter = actorWith({ orgId: 'org_1', org: ['access:read'] });
    await expect(svc.communitySummary('cmy_1', granter)).resolves.toEqual({
      spaces: null,
      members: 7,
      moderation: null,
    });
    expect(repo.communityAccessCount).toHaveBeenCalledWith('org_1', 'cmy_1');
    const lead = actorWith({
      orgId: 'org_1',
      org: ['access:read'],
      content: { cmy_1: ['communities:moderate'] },
    });
    await expect(svc.communitySummary('cmy_1', lead)).resolves.toEqual({
      spaces: 3,
      members: 7,
      moderation: QUEUE,
    });
    expect(moderation.moderationCounts).toHaveBeenCalledWith('cmy_1', lead);
  });

  it('refuses a community summary to someone who neither reads the community nor access, and 404s an unknown community', async () => {
    const { svc, repo } = build();
    const elsewhere = actorWith({ orgId: 'org_1', content: { cmy_2: ['communities:read'] } });
    await expect(svc.communitySummary('cmy_1', elsewhere)).rejects.toThrow(ForbiddenError);
    await expect(svc.communitySummary('cmy_1', actorWith({ orgId: 'org_1' }))).rejects.toThrow(
      ForbiddenError,
    );
    expect(repo.communitySpaceCount).not.toHaveBeenCalled();
    vi.mocked(repo.communitySpaceCount).mockResolvedValue(null);
    const host = actorWith({ orgId: 'org_1', content: { cmy_9: ['communities:read'] } });
    await expect(svc.communitySummary('cmy_9', host)).rejects.toThrow(NotFoundError);
    vi.mocked(repo.communityAccessCount).mockResolvedValue(null);
    const granter = actorWith({ orgId: 'org_1', org: ['access:read'] });
    await expect(svc.communitySummary('cmy_9', granter)).rejects.toThrow(NotFoundError);
  });

  it('counts the upcoming events in the org overview', async () => {
    const { svc } = build();
    await expect(svc.overview(actorWith({ org: ['analytics:read'] }))).resolves.toMatchObject({
      upcomingEvents: 3,
    });
  });

  it('answers 404 for the analytics of an event that does not exist', async () => {
    const { svc, repo } = build();
    const sarah = actorWith({ org: ['events:read'] });
    await expect(svc.eventAnalytics('evn_9', sarah)).rejects.toThrow(NotFoundError);
    expect(repo.eventAnalytics).not.toHaveBeenCalled();
  });

  it("adds the event's capacity to its figures, counting grants before the start", async () => {
    const { svc, repo } = build();
    const sarah = actorWith({ orgId: 'org_1', org: ['events:read'] });
    await expect(svc.eventAnalytics('evn_1', sarah)).resolves.toEqual({
      attendees: 9,
      capacity: 20,
      bySource: { self: 7, manual: 1, automation: 0, bundle: 1 },
      revoked: 1,
      grantsOverTime: [{ date: '2026-05-01', count: 8 }],
    });
    expect(repo.eventAnalytics).toHaveBeenCalledWith('org_1', 'evn_1', EVENT_STARTS);
  });
});
