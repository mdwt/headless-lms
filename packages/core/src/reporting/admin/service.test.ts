import { describe, expect, it, vi } from 'vitest';
import { actorWith, MEMBER_ROLE_KEY, type OrgUserProfile } from '../../organizations/index.js';
import type { OrgUserIdsQuery } from '../../organizations/index.js';
import type { EffectivePermissions } from '../../shared/actor.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors.js';
import type { AdminReportRepository, PermissionsReader, SpaceOpenersReader } from './ports.js';
import { AdminReportServiceImpl } from './service.js';
import { createFileUrls } from '../../assets/index.js';

const PAGE = { page: 1, pageSize: 20 };

const STUDENT = {
  id: 'ou_james',
  status: 'active' as const,
  entitlementCount: 1,
  avgProgress: 0,
  joinedAt: '2026-01-01T00:00:00.000Z',
  lastActiveAt: null,
  items: [{ contentId: 'crs_1', contentType: 'course' as const, title: 'Wheel Throwing' }],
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
    courseLearners: vi.fn(async () => ({
      rows: [],
      total: 0,
      counts: { active: 0, expired: 0, revoked: 0 },
      ...PAGE,
    })),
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
    spaceRoster: vi.fn(async () => ({
      rows: [],
      total: 0,
      ...PAGE,
      counts: { requested: 0, invited: 0, active: 0, revoked: 0 },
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

function build() {
  const repo = fakeRepo();
  const lookups = orgPeople();
  return {
    repo,
    lookups,
    svc: new AdminReportServiceImpl({
      repo,
      permissions: people,
      people: lookups,
      spaces,
      events,
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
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
      ['listStudents', () => svc.listStudents(PAGE, nobody)],
      ['getStudent', () => svc.getStudent('ou_james', nobody)],
      ['studentAnalytics', () => svc.studentAnalytics('ou_james', nobody)],
      ['communityAnalytics', () => svc.communityAnalytics('cmy_1', nobody)],
      ['communityMembers', () => svc.communityMembers('cmy_1', PAGE, nobody)],
      ['spaceRoster', () => svc.spaceRoster('cmy_1', 'spc_1', PAGE, nobody)],
      ['eventAttendees', () => svc.eventAttendees('evn_1', PAGE, nobody)],
      ['eventAnalytics', () => svc.eventAnalytics('evn_1', nobody)],
    ];
    for (const [name, call] of calls) {
      await expect(call(), name).rejects.toThrow(ForbiddenError);
    }
    for (const read of [...Object.values(repo), ...Object.values(lookups)]) {
      expect(read).not.toHaveBeenCalled();
    }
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
        title: 'Wheel Throwing',
        roleKey: 'instructor',
        roleName: 'Tutor',
      },
    ]);
    await expect(svc.getStudent('ou_james', admin)).resolves.toMatchObject({
      id: 'ou_james',
      firstName: 'James',
    });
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
      events,
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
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
    await svc.listStudents({ ...PAGE, sort: 'lastActiveAt' }, admin);
    expect(vi.mocked(repo.listStudents).mock.lastCall?.[1]).not.toHaveProperty('people');
    await svc.listStudents({ ...PAGE, sort: '-lastName' }, admin);
    expect(lookups.listOrgUserIds).toHaveBeenCalledWith('org_1', {
      search: undefined,
      sort: '-lastName',
    });
  });

  it('lists a community roster with access:read, each member team or not on that community', async () => {
    const { svc } = build();
    const page = await svc.communityMembers('cmy_1', PAGE, actorWith({ org: ['access:read'] }));
    expect(page?.rows.map(({ id, team, roleName }) => ({ id, team, roleName }))).toEqual([
      { id: 'ou_emma', team: true, roleName: 'Community lead' },
      { id: 'ou_oliver', team: false, roleName: null },
    ]);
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

  it("lists a space's roster to a moderator of its community, leaving out who opens every space", async () => {
    const { svc, repo } = build();
    const moderator = actorWith({ orgId: 'org_1', content: { cmy_1: ['communities:moderate'] } });
    const query = { ...PAGE, search: 'em', status: 'requested' as const };
    await expect(svc.spaceRoster('cmy_1', 'spc_1', query, moderator)).resolves.toMatchObject({
      total: 0,
    });
    expect(repo.spaceRoster).toHaveBeenCalledWith('org_1', 'cmy_1', 'spc_1', {
      ...query,
      excluding: ['ou_emma'],
      people: ['ou_emma'],
    });
    await expect(svc.spaceRoster('cmy_2', 'spc_1', PAGE, moderator)).rejects.toThrow(
      ForbiddenError,
    );
    vi.mocked(repo.spaceRoster).mockResolvedValue(null);
    await expect(svc.spaceRoster('cmy_1', 'spc_x', PAGE, moderator)).rejects.toThrow(NotFoundError);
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

  it("lists an event's attendees with events:read on it, with their source, date and avatar", async () => {
    const { svc, repo } = build();
    const tom = actorWith({ orgId: 'org_1', content: { evn_1: ['events:read'] } });
    const page = await svc.eventAttendees('evn_1', PAGE, tom);
    expect(repo.eventAttendees).toHaveBeenCalledWith('org_1', 'evn_1', PAGE);
    expect(page.rows).toEqual([
      {
        orgUserId: 'ou_james',
        name: 'James',
        avatarUrl: 'https://cdn.test/public/org_1/ou_james/ast_1',
        source: 'self',
        grantedAt: new Date('2026-05-01T09:00:00Z'),
      },
      {
        orgUserId: 'ou_lucy',
        name: 'A member',
        avatarUrl: null,
        source: 'bundle',
        grantedAt: new Date('2026-05-02T09:00:00Z'),
      },
    ]);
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
