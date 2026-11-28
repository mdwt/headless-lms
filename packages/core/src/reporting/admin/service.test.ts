import { describe, expect, it, vi } from 'vitest';
import { actorWith, MEMBER_ROLE_KEY, type OrgUserProfile } from '../../organizations/index.js';
import type { OrgUserIdsQuery } from '../../organizations/index.js';
import type { EffectivePermissions } from '../../shared/actor.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors.js';
import type {
  AdminReportRepository,
  CommentCountsReader,
  ModerationCountsReader,
  PermissionsReader,
  SpaceOpenersReader,
} from './ports.js';
import { AdminReportServiceImpl } from './service.js';
import { createFileUrls } from '../../assets/index.js';

const PAGE = { page: 1, pageSize: 20 };

const STUDENT = {
  id: 'ou_james',
  status: 'active' as const,
  entitlementCount: 1,
  avgProgress: 0,
  joinedAt: '2026-01-01T00:00:00.000Z',
  lastActivityAt: null,
  items: [{ contentId: 'crs_1', contentType: 'course' as const, title: 'Wheel Throwing' }],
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
    courseLearners: vi.fn(async () => ({ rows: [], total: 0, ...PAGE })),
    courseLearnerCounts: vi.fn(async () => ({ active: 3, expired: 1, revoked: 0 })),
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
    spaceInCommunity: vi.fn(async () => true),
    listStudents: vi.fn(async () => ({ rows: [STUDENT], total: 1, ...PAGE })),
    getStudent: vi.fn(async () => STUDENT),
    studentAnalytics: vi.fn(async () => null),
    communityAnalytics: vi.fn(async () => null),
    listTeamInviteEmails: vi.fn(async () => []),
    communityMembers: vi.fn(async () => ({
      rows: ['ou_emma', 'ou_oliver'],
      total: 2,
      ...PAGE,
    })),
    eventAttendees: vi.fn(async () => ({
      rows: [
        {
          orgUserId: 'ou_james',
          source: 'self' as const,
          grantedAt: new Date('2026-05-01T09:00:00Z'),
        },
        {
          orgUserId: 'ou_lucy',
          source: 'bundle' as const,
          grantedAt: new Date('2026-05-02T09:00:00Z'),
        },
      ],
      total: 2,
      ...PAGE,
    })),
    eventAnalytics: vi.fn(async () => ({
      attendees: 9,
      bySource: { self: 7, manual: 1, automation: 0, bundle: 1 },
      revoked: 1,
      grantsOverTime: [{ date: '2026-05-01', count: 8 }],
    })),
  };
}

function person(
  id: string,
  fields: Partial<OrgUserProfile> & Pick<OrgUserProfile, 'email'>,
): OrgUserProfile {
  return {
    id,
    status: 'active',
    firstName: null,
    lastName: null,
    image: null,
    displayName: null,
    headline: null,
    bio: null,
    imageAssetOrgId: null,
    imageAssetId: null,
    ...fields,
  };
}

const PEOPLE = [
  person('ou_emma', { firstName: 'Emma', email: 'emma@example.com' }),
  person('ou_james', {
    firstName: 'James',
    email: 'james@example.com',
    imageAssetOrgId: 'org_1',
    imageAssetId: 'ast_1',
  }),
  person('ou_oliver', { firstName: 'Oliver', email: 'oliver@example.com' }),
  person('ou_lucy', { status: 'invited', email: 'lucy@invite.test' }),
  person('ou_tutor', { status: 'invited', email: 'Tutor@Invite.test' }),
];

function orgPeople() {
  return {
    getOrgUserProfilesByIds: vi.fn(async (_orgId: string, ids: string[]) =>
      ids.flatMap((id) => PEOPLE.filter((one) => one.id === id)),
    ),
    listOrgUserIds: vi.fn(async (_orgId: string, query: OrgUserIdsQuery) => {
      const needle = query.search?.toLowerCase();
      const matches = PEOPLE.filter(
        (one) =>
          (!query.status || one.status === query.status) &&
          (!needle ||
            (one.status === 'active' && (one.firstName ?? '').toLowerCase().includes(needle)) ||
            (one.email ?? '').toLowerCase().includes(needle)),
      );
      const named = matches.filter((one) => one.status === 'active');
      if (query.sort?.startsWith('-')) {
        named.reverse();
      }
      return [...named, ...matches.filter((one) => one.status === 'invited')].map((one) => one.id);
    }),
    getOrgUsersByEmails: vi.fn(async (orgId: string, emails: string[]) => {
      const wanted = new Set(emails.map((email) => email.toLowerCase()));
      return PEOPLE.filter((one) => one.email && wanted.has(one.email.toLowerCase())).map(
        (one) => ({
          id: one.id,
          orgId,
          userId: `usr_${one.id}`,
          status: one.status,
          createdAt: EVENT_STARTS,
          updatedAt: EVENT_STARTS,
        }),
      );
    }),
  };
}

const EVENT_STARTS = new Date('2026-05-12T16:00:00Z');

const events = {
  findEvent: vi.fn(async (id: string) =>
    id === 'evn_1' ? ({ id, startsAt: EVENT_STARTS, settings: { capacity: 20 } } as never) : null,
  ),
};

const people: PermissionsReader = {
  permissionsOfMany: async (_orgId, ids) =>
    new Map<string, EffectivePermissions>(
      ids.map((id) => [
        id,
        id === 'ou_emma'
          ? actorWith({
              content: { cmy_1: ['communities:moderate'] },
              contentRoles: { cmy_1: { key: 'moderator', name: 'Community lead', team: true } },
            }).permissions
          : id === 'ou_james'
            ? actorWith({
                content: { crs_1: ['courses:write'] },
                contentRoles: { crs_1: { key: 'instructor', name: 'Tutor', team: true } },
              }).permissions
            : actorWith().permissions,
      ]),
    ),
};

const spaces: SpaceOpenersReader = {
  everySpaceOpeners: vi.fn(async () => ['ou_emma']),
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
  const lookups = orgPeople();
  const moderation: ModerationCountsReader = {
    moderationCounts: vi.fn(async (communityId, actor) =>
      actor.permissions.has('communities:moderate', communityId) ? QUEUE : null,
    ),
  };
  return {
    repo,
    lookups,
    moderation,
    svc: new AdminReportServiceImpl({
      repo,
      permissions: people,
      people: lookups,
      spaces,
      comments,
      moderation,
      events,
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
      files,
    }),
  };
}

describe('AdminReportService', () => {
  it('refuses every method a person can call to an actor who holds nothing', async () => {
    const { svc, repo, lookups } = build();
    const nobody = actorWith();
    const calls: [string, () => Promise<unknown>][] = [
      ['overview', () => svc.overview(nobody)],
      ['enrollments', () => svc.enrollments(30, nobody)],
      ['courseAnalytics', () => svc.courseAnalytics('crs_1', nobody)],
      ['courseEnrollments', () => svc.courseEnrollments('crs_1', 30, nobody)],
      ['courseLearners', () => svc.courseLearners('crs_1', PAGE, nobody)],
      ['courseSummary', () => svc.courseSummary('crs_1', nobody)],
      ['downloadSummary', () => svc.downloadSummary('dwn_1', nobody)],
      ['downloadFiles', () => svc.downloadFiles('dwn_1', PAGE, nobody)],
      ['eventFiles', () => svc.eventFiles('evn_1', PAGE, nobody)],
      ['communitySummary', () => svc.communitySummary('cmy_1', nobody)],
      ['listStudents', () => svc.listStudents(PAGE, nobody)],
      ['getStudent', () => svc.getStudent('ou_james', nobody)],
      ['studentAnalytics', () => svc.studentAnalytics('ou_james', nobody)],
      ['communityAnalytics', () => svc.communityAnalytics('cmy_1', nobody)],
      ['communityMembers', () => svc.communityMembers('cmy_1', PAGE, nobody)],
      ['eventAttendees', () => svc.eventAttendees('evn_1', PAGE, nobody)],
      ['eventAnalytics', () => svc.eventAnalytics('evn_1', nobody)],
    ];
    for (const [name, call] of calls) {
      await expect(call(), name).rejects.toThrow(ForbiddenError);
    }
    for (const read of [...Object.values(repo), ...Object.values(lookups)]) {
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

  it('lists students with people:read in name order, with their profile and item roles', async () => {
    const { svc, repo } = build();
    const admin = actorWith({ orgId: 'org_1', org: ['people:read'] });
    const page = await svc.listStudents(PAGE, admin);
    expect(repo.listTeamInviteEmails).toHaveBeenCalledWith('org_1', MEMBER_ROLE_KEY);
    expect(repo.listStudents).toHaveBeenCalledWith('org_1', {
      ...PAGE,
      people: ['ou_emma', 'ou_james', 'ou_oliver', 'ou_lucy', 'ou_tutor'],
      invitedTeam: [],
    });
    expect(page.rows[0]).toMatchObject({
      firstName: 'James',
      lastName: null,
      email: 'james@example.com',
    });
    expect(page.rows[0]?.items).toEqual([
      {
        contentId: 'crs_1',
        contentType: 'course',
        title: null,
        roleKey: 'instructor',
        roleName: 'Tutor',
      },
    ]);
    await expect(svc.getStudent('ou_james', admin)).resolves.toMatchObject({
      id: 'ou_james',
      firstName: 'James',
    });
    const reader = actorWith({ orgId: 'org_1', org: ['people:read', 'courses:read'] });
    const titled = await svc.getStudent('ou_james', reader);
    expect(titled.items[0]?.title).toBe('Wheel Throwing');
  });

  it('shows an invited student only the email on the invite', async () => {
    const { svc, repo } = build();
    vi.mocked(repo.getStudent).mockResolvedValue({ ...STUDENT, id: 'ou_lucy', status: 'invited' });
    await expect(
      svc.getStudent('ou_lucy', actorWith({ org: ['people:read'] })),
    ).resolves.toMatchObject({
      id: 'ou_lucy',
      firstName: null,
      lastName: null,
      email: 'lucy@invite.test',
      image: null,
    });
  });

  it('resolves only the team invite emails to org users, however many students are invited', async () => {
    const repo = fakeRepo();
    const invitedStudents = Array.from({ length: 500 }, (_, i) =>
      person(`ou_student_${i}`, { status: 'invited', email: `student${i}@invite.test` }),
    );
    const everyone = [...PEOPLE, ...invitedStudents];
    const lookups = {
      getOrgUserProfilesByIds: vi.fn(async (_orgId: string, ids: string[]) =>
        ids.flatMap((id) => everyone.filter((one) => one.id === id)),
      ),
      listOrgUserIds: vi.fn(async () => everyone.map((one) => one.id)),
      getOrgUsersByEmails: orgPeople().getOrgUsersByEmails,
    };
    const svc = new AdminReportServiceImpl({
      repo,
      permissions: people,
      people: lookups,
      spaces,
      comments,
      moderation: { moderationCounts: async () => null },
      events,
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
      files,
    });
    vi.mocked(repo.listTeamInviteEmails).mockResolvedValue(['TUTOR@invite.test']);
    vi.mocked(repo.listStudents).mockResolvedValue({ rows: [], total: 0, ...PAGE });

    await svc.listStudents(
      { ...PAGE, sort: '-avgProgress' },
      actorWith({ orgId: 'org_1', org: ['people:read'] }),
    );

    expect(lookups.getOrgUsersByEmails).toHaveBeenCalledTimes(1);
    expect(lookups.getOrgUsersByEmails).toHaveBeenCalledWith('org_1', ['TUTOR@invite.test']);
    expect(lookups.listOrgUserIds).not.toHaveBeenCalled();
    expect(lookups.getOrgUserProfilesByIds).not.toHaveBeenCalledWith(
      'org_1',
      expect.arrayContaining(['ou_student_0']),
    );
    expect(vi.mocked(repo.listStudents).mock.lastCall?.[1]).toMatchObject({
      invitedTeam: ['ou_tutor'],
    });
  });

  it('leaves an active org user with a pending team invite among the students', async () => {
    const { svc, repo, lookups } = build();
    vi.mocked(repo.listTeamInviteEmails).mockResolvedValue([
      'emma@example.com',
      'tutor@invite.test',
    ]);

    await svc.listStudents(
      { ...PAGE, sort: '-avgProgress' },
      actorWith({ orgId: 'org_1', org: ['people:read'] }),
    );

    expect(lookups.getOrgUsersByEmails).toHaveBeenCalledWith('org_1', [
      'emma@example.com',
      'tutor@invite.test',
    ]);
    expect(vi.mocked(repo.listStudents).mock.lastCall?.[1]).toMatchObject({
      invitedTeam: ['ou_tutor'],
    });
  });

  it('searches students through organizations and leaves out who was invited to the team', async () => {
    const { svc, repo, lookups } = build();
    vi.mocked(repo.listTeamInviteEmails).mockResolvedValue(['tutor@invite.test']);
    const admin = actorWith({ orgId: 'org_1', org: ['people:read'] });
    await svc.listStudents({ ...PAGE, search: ' invite ', sort: '-avgProgress' }, admin);
    expect(lookups.listOrgUserIds).toHaveBeenCalledWith('org_1', {
      search: 'invite',
      sort: undefined,
    });
    expect(repo.listStudents).toHaveBeenLastCalledWith('org_1', {
      ...PAGE,
      search: ' invite ',
      sort: '-avgProgress',
      people: ['ou_lucy', 'ou_tutor'],
      invitedTeam: ['ou_tutor'],
    });
    await svc.listStudents({ ...PAGE, sort: 'lastActivityAt' }, admin);
    expect(vi.mocked(repo.listStudents).mock.lastCall?.[1]).not.toHaveProperty('people');
    await svc.listStudents({ ...PAGE, sort: '-email' }, admin);
    expect(lookups.listOrgUserIds).toHaveBeenCalledWith('org_1', {
      search: undefined,
      sort: '-email',
    });
    await svc.listStudents({ ...PAGE, sort: '-name' }, admin);
    expect(lookups.listOrgUserIds).toHaveBeenLastCalledWith('org_1', {
      search: undefined,
      sort: '-firstName',
    });
  });

  it('lists grant candidates only with both people:read and access:read, and 404s for a product that does not exist', async () => {
    const { svc, repo } = build();
    const people = actorWith({ orgId: 'org_1', org: ['people:read'] });
    const access = actorWith({ orgId: 'org_1', org: ['access:read'] });
    const granter = actorWith({ orgId: 'org_1', org: ['people:read', 'access:read'] });
    await expect(svc.listStudents({ ...PAGE, withoutAccessTo: 'crs_1' }, people)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(svc.listStudents({ ...PAGE, withoutAccessTo: 'crs_1' }, access)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(svc.listStudents(PAGE, access)).rejects.toThrow(ForbiddenError);
    expect(repo.listStudents).not.toHaveBeenCalled();
    await expect(
      svc.listStudents({ ...PAGE, withoutAccessTo: 'crs_1' }, granter),
    ).resolves.toMatchObject({ total: 1 });
    expect(vi.mocked(repo.listStudents).mock.lastCall?.[1]).toMatchObject({
      withoutAccessTo: 'crs_1',
    });
    vi.mocked(repo.listStudents).mockResolvedValue(null);
    await expect(svc.listStudents({ ...PAGE, withoutAccessTo: 'crs_9' }, granter)).rejects.toThrow(
      NotFoundError,
    );
  });

  it('refuses grant candidates to someone who only holds a course', async () => {
    const { svc, repo } = build();
    const instructor = actorWith({
      orgId: 'org_1',
      content: { crs_1: ['courses:read', 'progress:read'] },
    });
    await expect(
      svc.listStudents({ ...PAGE, withoutAccessTo: 'crs_1' }, instructor),
    ).rejects.toThrow(ForbiddenError);
    expect(repo.listStudents).not.toHaveBeenCalled();
  });

  it('lists the people who hold a community with access:read, each member team or not on that community', async () => {
    const { svc } = build();
    const page = await svc.communityMembers('cmy_1', PAGE, actorWith({ org: ['access:read'] }));
    expect(page?.rows.map(({ id, team, roleName }) => ({ id, team, roleName }))).toEqual([
      { id: 'ou_emma', team: true, roleName: 'Community lead' },
      { id: 'ou_oliver', team: false, roleName: null },
    ]);
  });

  it("refuses a community's members to someone who only reads that community", async () => {
    const { svc, repo } = build();
    const host = actorWith({ orgId: 'org_1', content: { cmy_1: ['communities:read'] } });
    await expect(svc.communityMembers('cmy_1', PAGE, host)).rejects.toThrow(ForbiddenError);
    expect(repo.communityMembers).not.toHaveBeenCalled();
  });

  it('marks the community members who open every space', async () => {
    const { svc } = build();
    const page = await svc.communityMembers('cmy_1', PAGE, actorWith({ org: ['access:read'] }));
    expect(spaces.everySpaceOpeners).toHaveBeenCalledWith('org_1', 'cmy_1');
    expect(page.rows.map(({ id, opensEverySpace }) => ({ id, opensEverySpace }))).toEqual([
      { id: 'ou_emma', opensEverySpace: true },
      { id: 'ou_oliver', opensEverySpace: false },
    ]);
  });

  it('leaves out who opens every space when listing members who can be placed in a space', async () => {
    const { svc, repo } = build();
    const reader = actorWith({ orgId: 'org_1', org: ['access:read'] });
    await svc.communityMembers('cmy_1', { ...PAGE, notInSpace: 'spc_1' }, reader);
    const everyone = ['ou_emma', 'ou_james', 'ou_oliver', 'ou_lucy', 'ou_tutor'];
    expect(repo.communityMembers).toHaveBeenCalledWith('org_1', 'cmy_1', {
      ...PAGE,
      notInSpace: 'spc_1',
      excluding: ['ou_emma'],
      people: everyone,
    });
    await svc.communityMembers('cmy_1', PAGE, reader);
    expect(repo.communityMembers).toHaveBeenLastCalledWith('org_1', 'cmy_1', {
      ...PAGE,
      people: everyone,
    });
  });

  it('404s for members to place in a space that is not in the community', async () => {
    const { svc, repo } = build();
    vi.mocked(repo.spaceInCommunity).mockResolvedValue(false);
    const reader = actorWith({ orgId: 'org_1', org: ['access:read'] });
    await expect(
      svc.communityMembers('cmy_1', { ...PAGE, notInSpace: 'spc_other' }, reader),
    ).rejects.toThrow(NotFoundError);
    expect(repo.spaceInCommunity).toHaveBeenCalledWith('org_1', 'cmy_1', 'spc_other');
    expect(repo.communityMembers).not.toHaveBeenCalled();
  });

  it('sorts community members by name or email through organizations', async () => {
    const { svc, lookups } = build();
    const reader = actorWith({ orgId: 'org_1', org: ['access:read'] });
    await svc.communityMembers('cmy_1', { ...PAGE, sort: '-email' }, reader);
    expect(lookups.listOrgUserIds).toHaveBeenLastCalledWith('org_1', {
      search: undefined,
      sort: '-email',
    });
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

  it("lists a course's learners with progress:read on that course and refuses another course", async () => {
    const { svc, repo } = build();
    const tutor = actorWith({ orgId: 'org_1', content: { crs_1: ['progress:read'] } });
    const query = { ...PAGE, search: 'ja' };
    await expect(svc.courseLearners('crs_1', query, tutor)).resolves.toMatchObject({ total: 0 });
    expect(repo.courseLearners).toHaveBeenCalledWith('org_1', 'crs_1', {
      ...query,
      people: ['ou_james'],
    });
    await expect(svc.courseLearners('crs_2', PAGE, tutor)).rejects.toThrow(ForbiddenError);
    const reader = actorWith({ orgId: 'org_1', content: { crs_1: ['courses:read'] } });
    await expect(svc.courseLearners('crs_1', PAGE, reader)).rejects.toThrow(ForbiddenError);
    expect(repo.courseLearners).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for the learners of a course that does not exist', async () => {
    const { svc, repo } = build();
    vi.mocked(repo.courseLearners).mockResolvedValue(null);
    const tutor = actorWith({ content: { crs_9: ['progress:read'] } });
    await expect(svc.courseLearners('crs_9', PAGE, tutor)).rejects.toThrow(NotFoundError);
  });

  it('counts the upcoming events in the org overview', async () => {
    const { svc } = build();
    await expect(svc.overview(actorWith({ org: ['analytics:read'] }))).resolves.toMatchObject({
      upcomingEvents: 3,
    });
  });

  it("lists an event's attendees with events:read on it, each person with their email, source and date", async () => {
    const { svc, repo, lookups } = build();
    const tom = actorWith({ orgId: 'org_1', content: { evn_1: ['events:read'] } });
    const page = await svc.eventAttendees('evn_1', PAGE, tom);
    expect(repo.eventAttendees).toHaveBeenCalledWith('org_1', 'evn_1', PAGE);
    expect(lookups.listOrgUserIds).not.toHaveBeenCalled();
    expect(page.rows).toEqual([
      {
        person: {
          id: 'ou_james',
          firstName: 'James',
          lastName: null,
          email: 'james@example.com',
          image: null,
        },
        source: 'self',
        grantedAt: new Date('2026-05-01T09:00:00Z'),
      },
      {
        person: {
          id: 'ou_lucy',
          firstName: null,
          lastName: null,
          email: 'lucy@invite.test',
          image: null,
        },
        source: 'bundle',
        grantedAt: new Date('2026-05-02T09:00:00Z'),
      },
    ]);
    await svc.eventAttendees('evn_1', { ...PAGE, search: 'jam', sort: 'name' }, tom);
    expect(lookups.listOrgUserIds).toHaveBeenCalledWith('org_1', {
      search: 'jam',
      sort: 'firstName',
    });
    expect(repo.eventAttendees).toHaveBeenLastCalledWith('org_1', 'evn_1', {
      ...PAGE,
      search: 'jam',
      sort: 'name',
      people: ['ou_james'],
    });
    await expect(svc.eventAttendees('evn_2', PAGE, tom)).rejects.toThrow(ForbiddenError);
  });

  it('answers 404 for the attendees and analytics of an event that does not exist', async () => {
    const { svc, repo } = build();
    const sarah = actorWith({ org: ['events:read'] });
    await expect(svc.eventAttendees('evn_9', PAGE, sarah)).rejects.toThrow(NotFoundError);
    await expect(svc.eventAnalytics('evn_9', sarah)).rejects.toThrow(NotFoundError);
    expect(repo.eventAttendees).not.toHaveBeenCalled();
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
