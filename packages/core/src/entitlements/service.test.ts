import { describe, it, expect, vi, type Mock } from 'vitest';
import { EntitlementsServiceImpl } from './service.js';
import type {
  EntitlementsRepository,
  EntitlementsUnitOfWork,
  GrantListRow,
  PermissionHolders,
  SpaceMembersQuery,
  ContentReader,
} from './ports.js';
import type { Entitlement, SpaceMember } from './model.js';
import type { NewDomainEvent, OutboxAppender } from '../shared/ports.js';
import type { Actor } from '../shared/actor.js';
import type { Event, SpaceDetail } from '../content/index.js';
import type { OrgUserProfile, Permission } from '../types/index.js';
import type { RoleKeys } from '../organizations/index.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../shared/errors.js';
import { actorWith } from '../organizations/index.js';

const SAMPLE: Entitlement = {
  orgId: 'org-1',
  id: 'e1',
  orgUserId: 's1',
  bundleId: null,
  contentId: 'c1',
  status: 'active',
  grantedAt: new Date('2026-01-01T00:00:00Z'),
  expiresAt: null,
  revokedAt: null,
  source: 'manual',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const MEMBER: SpaceMember = {
  orgId: 'org-1',
  id: 'spm_1',
  communityId: 'cmy_1',
  spaceId: 'spc_1',
  orgUserId: 'ou_member',
  status: 'requested',
  source: 'request',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const SPACE: SpaceDetail = {
  orgId: 'org-1',
  id: 'spc_1',
  communityId: 'cmy_1',
  name: 'Founders',
  description: '',
  seq: 0,
  accessRule: 'by_request',
  capacity: null,
  settings: { comments: true, reactions: true, requireReview: false },
  coverAssetId: null,
  backgroundAssetId: null,
  iconAssetId: null,
  topics: [],
  links: [],
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const EVENT: Event = {
  orgId: 'org-1',
  id: 'evn_1',
  type: 'event',
  title: 'Conversation practice',
  description: '',
  thumbnailAssetId: null,
  status: 'published',
  startsAt: new Date('2099-05-12T16:00:00Z'),
  endsAt: new Date('2099-05-12T17:00:00Z'),
  timeZone: 'Europe/London',
  location: { venue: null, online: null },
  recording: null,
  settings: { type: 'public', capacity: null, notifications: true, replay: true },
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const student: Actor = actorWith({ id: 'ou_member', orgId: 'org-1' });
const owner: Actor = actorWith({ id: 'ou_owner', orgId: 'org-1', owner: true });
const moderator: Actor = actorWith({
  id: 'ou_mod',
  orgId: 'org-1',
  content: { cmy_1: ['communities:moderate'] },
});
const admin: Actor = actorWith({ id: 'ou_admin', orgId: 'org-1', org: ['access:write'] });
const SYSTEM: Actor = actorWith({ id: 'system', orgId: 'org-1', owner: true });
const FILE_URLS = {
  publicImage: (orgId: string, orgUserId: string, assetId: string) =>
    `https://cdn.test/${orgId}/${orgUserId}/${assetId}`,
};

const HOLDERS: Partial<Record<Permission, string[]>> = {
  'communities:read': ['ou_owner'],
  'communities:moderate': ['ou_owner', 'ou_mod'],
};

const ROLE_KEYS: Partial<Record<Permission, RoleKeys>> = {
  'communities:read': { org: ['owner'], item: [] },
  'communities:moderate': { org: ['owner'], item: ['moderator'] },
};

const OPENERS = {
  readers: ROLE_KEYS['communities:read']!,
  moderators: ROLE_KEYS['communities:moderate']!,
};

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

const LISTED: GrantListRow = {
  ...SAMPLE,
  target: { type: 'course', id: 'c1', title: 'Title c1' },
  profile: profileOf('s1'),
};

function fakePermissions(over?: Partial<PermissionHolders>): PermissionHolders {
  return {
    holders: vi.fn(async (_orgId: string, permission: Permission) => HOLDERS[permission] ?? []),
    roleKeysGranting: vi.fn(async (_orgId: string, _type: string, permissions: Permission[]) =>
      Object.fromEntries(
        permissions.map((permission) => [
          permission,
          ROLE_KEYS[permission] ?? { org: [], item: [] },
        ]),
      ),
    ) as PermissionHolders['roleKeysGranting'],
    systemActor: vi.fn(() => SYSTEM),
    ...over,
  };
}

type Holds = (orgId: string, orgUserId: string, communityId: string) => Promise<boolean>;
type FakeRepo = EntitlementsRepository & { hasCommunityAccess: Mock<Holds> };

function fakeRepo(
  over: Partial<EntitlementsRepository> & { hasCommunityAccess?: Holds } = {},
): FakeRepo {
  const { hasCommunityAccess: holds, ...rest } = over;
  const hasCommunityAccess: Mock<Holds> = vi.fn(holds ?? (async () => true));
  const findSpaceMember = rest.findSpaceMember ?? vi.fn().mockResolvedValue(null);
  const accessAmong: EntitlementsRepository['accessAmong'] = async (
    orgId,
    targetIds,
    spaceId,
    orgUserIds,
  ) =>
    Promise.all(
      orgUserIds.map(async (orgUserId) => {
        const granted =
          targetIds[0] !== undefined && (await hasCommunityAccess(orgId, orgUserId, targetIds[0]));
        const row = spaceId ? await findSpaceMember(orgId, spaceId, orgUserId) : null;
        return { orgUserId, granted, activeInSpace: row?.status === 'active' };
      }),
    );
  const listGrantTargets: EntitlementsRepository['listGrantTargets'] = async (orgId, orgUserId) =>
    (await hasCommunityAccess(orgId, orgUserId, 'cmy_1'))
      ? [{ contentId: 'cmy_1', bundleId: null }]
      : [];
  return {
    list: vi.fn().mockResolvedValue({ rows: [LISTED], total: 1, page: 1, pageSize: 20 }),
    courseLearners: vi.fn().mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 20 }),
    eventAttendees: vi.fn().mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 20 }),
    insert: vi.fn().mockResolvedValue(SAMPLE),
    lockGrant: vi.fn().mockResolvedValue(SAMPLE),
    revoke: vi.fn().mockResolvedValue(SAMPLE),
    listGrantTargets: vi.fn(listGrantTargets),
    holdsAnyGrant: vi.fn().mockResolvedValue(false),
    accessAmong: vi.fn(accessAmong),
    findSpaceMember,
    lockSpaceMember: findSpaceMember,
    listSpaceMembers: vi.fn().mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 20 }),
    spaceMemberCounts: vi
      .fn()
      .mockResolvedValue({ requested: 0, invited: 0, active: 0, revoked: 0 }),
    insertSpaceMember: vi.fn(async (_orgId, input) => ({ ...MEMBER, ...input })),
    updateSpaceMemberStatus: vi.fn(async (_orgId, id, status) => ({ ...MEMBER, id, status })),
    deleteSpaceMember: vi.fn().mockResolvedValue(undefined),
    countActiveSpaceMembers: vi.fn().mockResolvedValue(0),
    activeSpaceIds: vi.fn().mockResolvedValue([]),
    listGrantsExpiredBy: vi.fn().mockResolvedValue([]),
    listGrantsEndingBetween: vi.fn().mockResolvedValue([]),
    orgIdsWithGrantsEndingBetween: vi.fn().mockResolvedValue(['org-1']),
    orgIdsWithDueNotices: vi.fn().mockResolvedValue(['org-1']),
    claimNotice: vi.fn().mockResolvedValue(true),
    communityMemberIds: vi.fn().mockResolvedValue([]),
    grantedOrgUserIds: vi.fn().mockResolvedValue([]),
    countGrantHolders: vi.fn().mockResolvedValue(3),
    lockCapacity: vi.fn().mockResolvedValue(undefined),
    listSpaceMembersFor: vi.fn().mockResolvedValue([]),
    ...rest,
    hasCommunityAccess,
  };
}

function inviteContent(): ContentReader {
  return fakeContent({
    getSpace: vi.fn().mockResolvedValue({ ...SPACE, accessRule: 'by_invite' }),
  });
}

function fakeContent(over?: Partial<ContentReader>): ContentReader {
  return {
    contentTypeOf: vi.fn(async (_orgId: string, id: string) =>
      id.startsWith('evn_') ? ('event' as const) : ('course' as const),
    ),
    listContentTitles: vi.fn(async (_orgId: string, query: { ids?: string[] }) =>
      (query.ids ?? []).map((id) => ({
        id,
        type: id.startsWith('b') ? ('bundle' as const) : ('course' as const),
        title: `Title ${id}`,
      })),
    ),
    findBundleItems: vi.fn().mockResolvedValue([]),
    listCommunitiesWithBundles: vi.fn(async (orgIds: string[], query: { ids?: string[] }) =>
      orgIds.flatMap((orgId) =>
        (query.ids ?? ['cmy_1']).map((id) => ({
          orgId,
          id,
          status: 'published' as const,
          bundleIds: [],
        })),
      ),
    ),
    getSpace: vi.fn().mockResolvedValue(SPACE),
    listSpaces: vi.fn().mockResolvedValue([SPACE]),
    getEvent: vi.fn().mockResolvedValue(EVENT),
    ...over,
  };
}

/** Pass-through unit of work: runs the callback with the fake repo as the
 *  tx-bound scope plus a capturing outbox appender. */
function fakeUow(repo: EntitlementsRepository) {
  const appended: NewDomainEvent[] = [];
  const append = vi.fn(async (events: NewDomainEvent[]) => {
    appended.push(...events);
  });
  const outbox: OutboxAppender = { append };
  const uow: EntitlementsUnitOfWork = {
    run: (fn) => fn({ entitlements: repo, outbox }),
  };
  return { uow, append, appended };
}

function build(repo = fakeRepo(), content = fakeContent(), permissions = fakePermissions()) {
  const { uow, append, appended } = fakeUow(repo);
  const svc = new EntitlementsServiceImpl({
    repo,
    content,
    permissions,
    fileUrls: FILE_URLS,
    uow,
  });
  return { svc, repo, content, append, appended, permissions };
}

describe('EntitlementsService', () => {
  it('lists entitlements via the read repository without appending events', async () => {
    const { svc, repo, append } = build();
    const page = await svc.list({ page: 1, pageSize: 20 }, admin);
    expect(page.rows).toHaveLength(1);
    expect(repo.list).toHaveBeenCalledWith('org-1', {
      page: 1,
      pageSize: 20,
      people: false,
      readable: expect.objectContaining({ bundle: false }),
    });
    expect(append).not.toHaveBeenCalled();
  });

  it('grants an entitlement (insert) and returns it', async () => {
    const { svc, repo } = build(fakeRepo({ lockGrant: vi.fn().mockResolvedValue(null) }));
    const result = await svc.grant({ orgUserId: 's1', contentId: 'c1', expiresAt: null }, admin);
    expect(result.id).toBe('e1');
    expect(repo.insert).toHaveBeenCalledWith('org-1', {
      orgUserId: 's1',
      contentId: 'c1',
      expiresAt: null,
      source: 'manual',
    });
  });

  it('appends entitlement.created (org + full snapshot) inside the unit of work', async () => {
    const { svc, appended } = build(fakeRepo({ lockGrant: vi.fn().mockResolvedValue(null) }));
    await svc.grant({ orgUserId: 's1', contentId: 'c1', expiresAt: null }, admin);
    expect(appended).toEqual([
      expect.objectContaining({
        type: 'entitlement.created',
        orgId: 'org-1',
        data: SAMPLE,
      }),
    ]);
  });

  it('writes nothing and emits nothing when the person already holds the grant unchanged', async () => {
    const expiresAt = new Date('2099-01-01T00:00:00Z');
    for (const held of [SAMPLE, { ...SAMPLE, expiresAt }]) {
      const { svc, repo, append } = build(fakeRepo({ lockGrant: vi.fn().mockResolvedValue(held) }));
      const result = await svc.grant(
        { orgUserId: 's1', contentId: 'c1', expiresAt: held.expiresAt && new Date(expiresAt) },
        admin,
      );
      expect(result).toBe(held);
      expect(repo.lockGrant).toHaveBeenCalledWith('org-1', {
        orgUserId: 's1',
        contentId: 'c1',
        bundleId: null,
      });
      expect(repo.insert).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
    }
  });

  it('emits entitlement.updated when an active grant gets another expiry', async () => {
    const expiresAt = new Date('2099-01-01T00:00:00Z');
    const renewed = { ...SAMPLE, expiresAt };
    const { svc, repo, appended } = build(fakeRepo({ insert: vi.fn().mockResolvedValue(renewed) }));
    const result = await svc.grant({ orgUserId: 's1', contentId: 'c1', expiresAt }, admin);
    expect(result).toBe(renewed);
    expect(repo.insert).toHaveBeenCalledWith('org-1', {
      orgUserId: 's1',
      contentId: 'c1',
      expiresAt,
      source: 'manual',
    });
    expect(appended.map((event) => [event.type, event.data])).toEqual([
      ['entitlement.updated', renewed],
    ]);
  });

  it('emits entitlement.created when a revoked or expired grant is granted again', async () => {
    const lapsed = [
      { ...SAMPLE, status: 'revoked' as const },
      { ...SAMPLE, expiresAt: new Date('2020-01-01T00:00:00Z') },
    ];
    for (const held of lapsed) {
      const { svc, repo, appended } = build(
        fakeRepo({ lockGrant: vi.fn().mockResolvedValue(held) }),
      );
      await svc.grant({ orgUserId: 's1', bundleId: null, contentId: 'c1', expiresAt: null }, admin);
      expect(repo.insert).toHaveBeenCalledOnce();
      expect(appended.map((event) => event.type)).toEqual(['entitlement.created']);
    }
  });

  it('looks for the held grant by bundle when a bundle is granted', async () => {
    const { svc, repo } = build(fakeRepo({ lockGrant: vi.fn().mockResolvedValue(null) }));
    await svc.grant({ orgUserId: 's1', bundleId: 'bnd_1', expiresAt: null }, admin);
    expect(repo.lockGrant).toHaveBeenCalledWith('org-1', {
      orgUserId: 's1',
      contentId: null,
      bundleId: 'bnd_1',
    });
  });

  it('revokes a direct grant to content via the tx-bound repository', async () => {
    const { svc, repo } = build();
    await svc.revoke({ orgUserId: 's1', contentId: 'c1' }, admin);
    expect(repo.lockGrant).toHaveBeenCalledWith('org-1', {
      orgUserId: 's1',
      contentId: 'c1',
      bundleId: null,
    });
    expect(repo.revoke).toHaveBeenCalledWith('org-1', 'e1');
  });

  it('revokes a grant to a bundle without reading a content type', async () => {
    const bundleGrant = { ...SAMPLE, id: 'e2', contentId: null, bundleId: 'b1' };
    const { svc, repo, content } = build(
      fakeRepo({ lockGrant: vi.fn().mockResolvedValue(bundleGrant) }),
    );
    await svc.revoke({ orgUserId: 's1', bundleId: 'b1' }, admin);
    expect(content.contentTypeOf).not.toHaveBeenCalled();
    expect(repo.lockGrant).toHaveBeenCalledWith('org-1', {
      orgUserId: 's1',
      contentId: null,
      bundleId: 'b1',
    });
    expect(repo.revoke).toHaveBeenCalledWith('org-1', 'e2');
  });

  it('appends entitlement.deleted on revoke', async () => {
    const { svc, appended } = build();
    await svc.revoke({ orgUserId: 's1', contentId: 'c1' }, admin);
    expect(appended).toEqual([
      expect.objectContaining({
        type: 'entitlement.deleted',
        orgId: 'org-1',
        data: SAMPLE,
      }),
    ]);
  });

  it('throws NotFoundError and appends nothing when revoke finds no grant to the bundle', async () => {
    const { svc, repo, append } = build(fakeRepo({ lockGrant: vi.fn().mockResolvedValue(null) }));
    await expect(svc.revoke({ orgUserId: 's1', bundleId: 'b1' }, admin)).rejects.toThrow(
      NotFoundError,
    );
    expect(repo.revoke).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it('does not append when the write fails — the error propagates out of run', async () => {
    const { svc, append } = build(
      fakeRepo({
        lockGrant: vi.fn().mockResolvedValue(null),
        insert: vi.fn().mockRejectedValue(new Error('boom')),
      }),
    );
    await expect(
      svc.grant({ orgUserId: 's1', contentId: 'c1', expiresAt: null }, admin),
    ).rejects.toThrow('boom');
    expect(append).not.toHaveBeenCalled();
  });

  it('opens content held directly without asking content', async () => {
    const repo = fakeRepo({
      listGrantTargets: vi.fn().mockResolvedValue([{ contentId: 'c1', bundleId: null }]),
    });
    const { svc, content } = build(repo);
    await expect(svc.hasAccess('org-1', 's1', 'c1')).resolves.toBe(true);
    expect(repo.listGrantTargets).toHaveBeenCalledWith('org-1', 's1');
    expect(content.findBundleItems).not.toHaveBeenCalled();
  });

  it('opens content through a held bundle that content says holds it', async () => {
    const repo = fakeRepo({
      listGrantTargets: vi.fn().mockResolvedValue([
        { contentId: 'c9', bundleId: null },
        { contentId: null, bundleId: 'b1' },
      ]),
    });
    const item = {
      orgId: 'org-1',
      bundleId: 'b1',
      contentId: 'c1',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const content = fakeContent({
      findBundleItems: vi.fn(async (_orgId: string, query: { contentIds?: string[] }) =>
        query.contentIds?.includes('c1') ? [item] : [],
      ),
    });
    const { svc } = build(repo, content);
    await expect(svc.hasAccess('org-1', 's1', 'c1')).resolves.toBe(true);
    await expect(svc.hasAccess('org-1', 's1', 'c2')).resolves.toBe(false);
    expect(content.findBundleItems).toHaveBeenCalledWith('org-1', {
      bundleIds: ['b1'],
      contentIds: ['c1'],
    });
  });

  it('reports no access without a grant, asking content nothing', async () => {
    const repo = fakeRepo({ listGrantTargets: vi.fn().mockResolvedValue([]) });
    const { svc, content } = build(repo);
    expect(await svc.hasAccess('org-1', 'nobody', 'c1')).toBe(false);
    expect(content.findBundleItems).not.toHaveBeenCalled();
  });

  it('lists accessible content as the direct grants and the items of held bundles, keeping the type asked through content', async () => {
    const content = fakeContent({
      findBundleItems: vi.fn().mockResolvedValue([
        {
          orgId: 'org-1',
          bundleId: 'b1',
          contentId: 'c2',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          orgId: 'org-1',
          bundleId: 'b1',
          contentId: 'c1',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]),
      listContentTitles: vi.fn().mockResolvedValue([{ id: 'c2', type: 'download', title: 'Kit' }]),
    });
    const repo = fakeRepo({
      listGrantTargets: vi.fn().mockResolvedValue([
        { contentId: 'c1', bundleId: null },
        { contentId: null, bundleId: 'b1' },
      ]),
    });
    const { svc } = build(repo, content);
    expect(await svc.listAccessibleContent('org-1', 's1')).toEqual(['c1', 'c2']);
    expect(content.findBundleItems).toHaveBeenCalledWith('org-1', { bundleIds: ['b1'] });
    expect(content.listContentTitles).not.toHaveBeenCalled();
    expect(await svc.listAccessibleContent('org-1', 's1', 'download')).toEqual(['c2']);
    expect(repo.listGrantTargets).toHaveBeenCalledWith('org-1', 's1');
    expect(content.listContentTitles).toHaveBeenCalledWith('org-1', {
      ids: ['c1', 'c2'],
      type: ['download'],
    });
  });

  it('lists only the direct grants without asking content when no bundle is held', async () => {
    const repo = fakeRepo({
      listGrantTargets: vi.fn().mockResolvedValue([{ contentId: 'c1', bundleId: null }]),
    });
    const { svc, content } = build(repo);
    expect(await svc.listAccessibleContent('org-1', 's1')).toEqual(['c1']);
    expect(content.findBundleItems).not.toHaveBeenCalled();
  });
});

describe('logging', () => {
  it('logs grant and revoke at info', async () => {
    const { createCapturingLogger } = await import('../shared/logger.js');
    const { logger, entries } = createCapturingLogger();
    const repo = fakeRepo({
      lockGrant: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(SAMPLE),
    });
    const { uow } = fakeUow(repo);
    const svc = new EntitlementsServiceImpl({
      repo,
      content: fakeContent(),
      fileUrls: FILE_URLS,
      permissions: fakePermissions(),
      uow,
      logger,
    });

    const entitlement = await svc.grant(
      {
        orgUserId: 's1',
        contentId: 'c1',
        expiresAt: null,
      },
      admin,
    );
    await svc.revoke({ orgUserId: 's1', contentId: 'c1' }, admin);

    expect(entries.map((e) => [e.level, e.msg])).toEqual([
      ['info', 'entitlement granted'],
      ['info', 'entitlement revoked'],
    ]);
    expect(entries[0]?.meta).toMatchObject({
      orgId: 'org-1',
      entitlementId: entitlement.id,
      orgUserId: 's1',
      contentId: 'c1',
    });
    expect(entries[1]?.meta).toMatchObject({
      orgId: 'org-1',
      entitlementId: entitlement.id,
      orgUserId: 's1',
      contentId: 'c1',
    });
  });
});

describe('community access', () => {
  it('takes a grant from the repository for a person without communities:read', async () => {
    const repo = fakeRepo({ hasCommunityAccess: vi.fn(async (_o, id) => id === 'ou_member') });
    const { svc } = build(repo);
    await expect(svc.isCommunityMember('cmy_1', student)).resolves.toBe(true);
    await expect(svc.isCommunityMember('cmy_1', moderator)).resolves.toBe(false);
    expect(repo.hasCommunityAccess).toHaveBeenCalledWith('org-1', 'ou_member', 'cmy_1');
  });

  it('makes a holder of communities:read a member without a grant', async () => {
    const repo = fakeRepo({ hasCommunityAccess: vi.fn().mockResolvedValue(false) });
    const { svc } = build(repo);
    const reader = actorWith({ orgId: 'org-1', content: { cmy_1: ['communities:read'] } });
    await expect(svc.isCommunityMember('cmy_1', reader)).resolves.toBe(true);
    await expect(svc.isCommunityMember('cmy_2', reader)).resolves.toBe(false);
    await expect(svc.isCommunityMember('cmy_1', owner)).resolves.toBe(true);
    expect(repo.hasCommunityAccess).toHaveBeenCalledTimes(1);
  });

  it('requires a grant for a member and a moderator', async () => {
    const repo = fakeRepo({ hasCommunityAccess: vi.fn().mockResolvedValue(false) });
    const { svc } = build(repo);
    await expect(svc.isCommunityMember('cmy_1', student)).resolves.toBe(false);
    await expect(svc.isCommunityMember('cmy_1', moderator)).resolves.toBe(false);
  });

  it('takes a grant to a bundle that holds the published community, and nothing for an unpublished one', async () => {
    const bundled = fakeContent({
      listCommunitiesWithBundles: vi
        .fn()
        .mockResolvedValue([
          { orgId: 'org-1', id: 'cmy_1', status: 'published', bundleIds: ['bnd_1'] },
        ]),
    });
    const holder = fakeRepo({
      listGrantTargets: vi.fn().mockResolvedValue([{ contentId: null, bundleId: 'bnd_1' }]),
    });
    await expect(build(holder, bundled).svc.isCommunityMember('cmy_1', student)).resolves.toBe(
      true,
    );
    expect(bundled.listCommunitiesWithBundles).toHaveBeenCalledWith(['org-1'], {
      ids: ['cmy_1'],
      status: 'published',
    });
    const other = fakeRepo({
      listGrantTargets: vi.fn().mockResolvedValue([{ contentId: null, bundleId: 'bnd_2' }]),
    });
    await expect(build(other, bundled).svc.isCommunityMember('cmy_1', student)).resolves.toBe(
      false,
    );
    const unpublished = fakeContent({ listCommunitiesWithBundles: vi.fn().mockResolvedValue([]) });
    await expect(
      build(fakeRepo(), unpublished).svc.isCommunityMember('cmy_1', student),
    ).resolves.toBe(false);
  });

  it('refuses a space to someone the repository does not know', async () => {
    const { svc } = build(fakeRepo({ listGrantTargets: vi.fn().mockResolvedValue([]) }));
    await expect(svc.canOpenSpace('spc_1', student)).resolves.toBe(false);
  });

  it('reads the space as the system actor', async () => {
    const { svc, content } = build();
    await svc.canOpenSpace('spc_1', student);
    expect(content.getSpace).toHaveBeenCalledWith('spc_1', SYSTEM);
  });

  it('lets a member open an all-members space and a space they have joined', async () => {
    const joined = { ...SPACE, id: 'spc_joined', accessRule: 'by_invite' as const };
    const hidden = { ...SPACE, id: 'spc_hidden', accessRule: 'by_request' as const };
    const open = { ...SPACE, id: 'spc_open', accessRule: 'all_members' as const };
    const repo = fakeRepo({
      activeSpaceIds: vi.fn().mockResolvedValue(['spc_joined']),
      findSpaceMember: vi.fn(async (_orgId, spaceId) =>
        spaceId === 'spc_joined' ? { ...MEMBER, spaceId, status: 'active' as const } : null,
      ),
    });
    const { svc } = build(
      repo,
      fakeContent({
        getSpace: vi.fn(async (id: string) =>
          id === 'spc_hidden' ? hidden : id === 'spc_joined' ? joined : open,
        ),
        listSpaces: vi.fn().mockResolvedValue([open, joined, hidden]),
      }),
    );
    await expect(svc.canOpenSpace('spc_open', student)).resolves.toBe(true);
    await expect(svc.canOpenSpace('spc_joined', student)).resolves.toBe(true);
    await expect(svc.canOpenSpace('spc_hidden', student)).resolves.toBe(false);
    await expect(svc.openSpaceIds('cmy_1', student)).resolves.toEqual(['spc_open', 'spc_joined']);
  });

  it('lets a moderator with a grant open every space', async () => {
    const hidden = { ...SPACE, id: 'spc_hidden', accessRule: 'by_invite' as const };
    const { svc } = build(
      fakeRepo(),
      fakeContent({ listSpaces: vi.fn().mockResolvedValue([SPACE, hidden]) }),
    );
    await expect(svc.canOpenSpace('spc_1', moderator)).resolves.toBe(true);
    await expect(svc.openSpaceIds('cmy_1', moderator)).resolves.toEqual(['spc_1', 'spc_hidden']);
  });

  it('refuses a moderator who holds no grant', async () => {
    const { svc } = build(fakeRepo({ hasCommunityAccess: vi.fn().mockResolvedValue(false) }));
    await expect(svc.canOpenSpace('spc_1', moderator)).resolves.toBe(false);
    await expect(svc.openSpaceIds('cmy_1', moderator)).resolves.toEqual([]);
  });

  it('lets a holder of communities:read open every space without a grant or a place', async () => {
    const { svc } = build(fakeRepo({ hasCommunityAccess: vi.fn().mockResolvedValue(false) }));
    await expect(svc.canOpenSpace('spc_1', owner)).resolves.toBe(true);
    await expect(svc.openSpaceIds('cmy_1', owner)).resolves.toEqual(['spc_1']);
  });
});

describe('space members', () => {
  it('shows a member only the active rows and shows staff and moderators every status', async () => {
    const rows: SpaceMember[] = [
      MEMBER,
      { ...MEMBER, id: 'spm_2', status: 'invited' },
      { ...MEMBER, id: 'spm_3', status: 'active' },
      { ...MEMBER, id: 'spm_4', status: 'revoked' },
    ];
    const listSpaceMembers = vi.fn(
      async (_orgId: string, _spaceId: string, query: SpaceMembersQuery) => {
        const kept = rows
          .filter((row) => !query.statuses || query.statuses.includes(row.status))
          .map((row) => ({ ...row, profile: profileOf(row.orgUserId) }));
        return { rows: kept, total: kept.length, page: query.page, pageSize: query.pageSize };
      },
    );
    const repo = fakeRepo({ listSpaceMembers });
    const content = fakeContent({
      getSpace: vi.fn().mockResolvedValue({ ...SPACE, accessRule: 'all_members' }),
    });
    const { svc } = build(repo, content);
    const page = { page: 1, pageSize: 20 };
    const own = await svc.listSpaceMembers('cmy_1', 'spc_1', page, student);
    expect(own.rows).toEqual([expect.objectContaining({ id: 'spm_3', status: 'active' })]);
    expect(own.total).toBe(1);
    expect(listSpaceMembers).toHaveBeenLastCalledWith('org-1', 'spc_1', {
      ...page,
      communityId: 'cmy_1',
      openers: OPENERS,
      statuses: ['active'],
      search: undefined,
      searchBy: 'names',
      sort: { field: 'createdAt', direction: 'asc' },
    });
    await expect(svc.listSpaceMembers('cmy_1', 'spc_1', page, moderator)).resolves.toMatchObject({
      rows: rows.map((row) => expect.objectContaining({ id: row.id })),
      total: 4,
    });
    await expect(svc.listSpaceMembers('cmy_1', 'spc_1', page, owner)).resolves.toMatchObject({
      total: 4,
    });
  });

  it('carries the person on each place, with the email only for a moderator', async () => {
    const repo = fakeRepo({
      listSpaceMembers: vi.fn().mockResolvedValue({
        rows: [{ ...MEMBER, profile: profileOf(MEMBER.orgUserId) }],
        total: 1,
        page: 1,
        pageSize: 20,
      }),
    });
    const content = fakeContent({
      getSpace: vi.fn().mockResolvedValue({ ...SPACE, accessRule: 'all_members' }),
    });
    const { svc } = build(repo, content);
    const page = { page: 1, pageSize: 20 };
    const person = {
      id: MEMBER.orgUserId,
      firstName: `First ${MEMBER.orgUserId}`,
      lastName: `Last ${MEMBER.orgUserId}`,
      image: null,
    };
    const moderated = await svc.listSpaceMembers('cmy_1', 'spc_1', page, moderator);
    expect(moderated.rows[0]?.person).toEqual({
      ...person,
      email: `${MEMBER.orgUserId}@example.com`,
    });
    const seen = await svc.listSpaceMembers('cmy_1', 'spc_1', page, student);
    expect(seen.rows[0]?.person).toEqual({ ...person, email: null });
    const member = await svc.listMemberSpaceMembers('cmy_1', 'spc_1', page, moderator);
    expect(member.rows[0]?.person).toEqual(person);
  });

  it('hands search and sort to the one list read, email search and sort only for a moderator', async () => {
    const listSpaceMembers = vi
      .fn()
      .mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 20 });
    const repo = fakeRepo({ listSpaceMembers });
    const content = fakeContent({
      getSpace: vi.fn().mockResolvedValue({ ...SPACE, accessRule: 'all_members' }),
    });
    const { svc, permissions } = build(repo, content);
    const page = { page: 1, pageSize: 20 };
    await svc.listSpaceMembers(
      'cmy_1',
      'spc_1',
      { ...page, search: 'emma', sort: '-name' },
      moderator,
    );
    expect(permissions.roleKeysGranting).toHaveBeenLastCalledWith('org-1', 'community', [
      'communities:read',
      'communities:moderate',
    ]);
    expect(listSpaceMembers).toHaveBeenLastCalledWith('org-1', 'spc_1', {
      ...page,
      communityId: 'cmy_1',
      openers: OPENERS,
      statuses: undefined,
      search: 'emma',
      searchBy: 'admin',
      sort: { field: 'name', direction: 'desc' },
    });
    await svc.listSpaceMembers('cmy_1', 'spc_1', { ...page, sort: '-status' }, moderator);
    expect(listSpaceMembers).toHaveBeenLastCalledWith(
      'org-1',
      'spc_1',
      expect.objectContaining({ sort: { field: 'status', direction: 'desc' } }),
    );
    await svc.listSpaceMembers('cmy_1', 'spc_1', { ...page, search: 'emma' }, student);
    expect(listSpaceMembers).toHaveBeenLastCalledWith(
      'org-1',
      'spc_1',
      expect.objectContaining({ search: 'emma', searchBy: 'names' }),
    );
    await svc.listMemberSpaceMembers('cmy_1', 'spc_1', { ...page, search: 'emma' }, moderator);
    expect(listSpaceMembers).toHaveBeenLastCalledWith(
      'org-1',
      'spc_1',
      expect.objectContaining({ search: 'emma', searchBy: 'names' }),
    );
    await expect(
      svc.listSpaceMembers('cmy_1', 'spc_1', { ...page, sort: 'email' }, student),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('lists no requests or invitations to someone who does not moderate the community', async () => {
    const listSpaceMembers = vi.fn();
    const content = fakeContent({
      getSpace: vi.fn().mockResolvedValue({ ...SPACE, accessRule: 'all_members' }),
    });
    const { svc } = build(fakeRepo({ listSpaceMembers }), content);
    await expect(
      svc.listSpaceMembers(
        'cmy_1',
        'spc_1',
        { page: 1, pageSize: 20, status: 'requested' },
        student,
      ),
    ).resolves.toEqual({ rows: [], total: 0, page: 1, pageSize: 20 });
    expect(listSpaceMembers).not.toHaveBeenCalled();
  });

  it('summarizes the places of a space per status for a moderator of its community', async () => {
    const counts = { requested: 2, invited: 1, active: 7, revoked: 3 };
    const spaceMemberCounts = vi.fn().mockResolvedValue(counts);
    const { svc } = build(fakeRepo({ spaceMemberCounts }));
    await expect(svc.spaceSummary('cmy_1', 'spc_1', moderator)).resolves.toEqual({
      members: counts,
    });
    expect(spaceMemberCounts).toHaveBeenCalledWith('org-1', 'spc_1', ['ou_owner', 'ou_mod']);
    await expect(svc.spaceSummary('cmy_1', 'spc_1', student)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(svc.spaceSummary('cmy_other', 'spc_1', owner)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('rejects a space that belongs to another community', async () => {
    const { svc, repo } = build();
    await expect(svc.requestJoin('cmy_other', 'spc_1', student)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(svc.leave('cmy_other', 'spc_1', student)).rejects.toBeInstanceOf(NotFoundError);
    expect(repo.insertSpaceMember).not.toHaveBeenCalled();
    expect(repo.deleteSpaceMember).not.toHaveBeenCalled();
  });

  it('records a join request from a community member', async () => {
    const { svc, appended } = build();
    const row = await svc.requestJoin('cmy_1', 'spc_1', student);
    expect(row).toMatchObject({ status: 'requested', source: 'request', orgUserId: 'ou_member' });
    expect(appended).toEqual([
      expect.objectContaining({
        type: 'entitlement.space_member.created',
        data: expect.objectContaining({ status: 'requested' }),
        metadata: { actorId: 'ou_member' },
      }),
    ]);
  });

  it('refuses a request from staff, a moderator, or someone without a grant', async () => {
    const { svc } = build(fakeRepo({ hasCommunityAccess: vi.fn().mockResolvedValue(false) }));
    await expect(svc.requestJoin('cmy_1', 'spc_1', owner)).rejects.toBeInstanceOf(ForbiddenError);
    const granted = build();
    await expect(granted.svc.requestJoin('cmy_1', 'spc_1', moderator)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(svc.requestJoin('cmy_1', 'spc_1', student)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses a request for an all-members space or a by-invite space', async () => {
    const all = build(
      fakeRepo(),
      fakeContent({ getSpace: vi.fn().mockResolvedValue({ ...SPACE, accessRule: 'all_members' }) }),
    );
    await expect(all.svc.requestJoin('cmy_1', 'spc_1', student)).rejects.toThrow(
      'An all-members space has no space members',
    );
    const hidden = build(
      fakeRepo(),
      fakeContent({ getSpace: vi.fn().mockResolvedValue({ ...SPACE, accessRule: 'by_invite' }) }),
    );
    await expect(hidden.svc.requestJoin('cmy_1', 'spc_1', student)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const invited = build(
      fakeRepo({ findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'invited' }) }),
      fakeContent({ getSpace: vi.fn().mockResolvedValue({ ...SPACE, accessRule: 'by_invite' }) }),
    );
    await expect(invited.svc.requestJoin('cmy_1', 'spc_1', student)).rejects.toThrow(
      'This space is by invitation',
    );
  });

  it('answers every space-member path on a hidden by-invite space as a missing space', async () => {
    const { svc } = build(fakeRepo(), inviteContent());
    const missing = build(fakeRepo(), fakeContent({ getSpace: vi.fn().mockResolvedValue(null) }));
    const paths = (service: typeof svc) => [
      service.requestJoin('cmy_1', 'spc_1', student),
      service.accept('cmy_1', 'spc_1', student),
      service.refuse('cmy_1', 'spc_1', student),
      service.leave('cmy_1', 'spc_1', student),
      service.invite('cmy_1', 'spc_1', 'ou_other', student),
      service.listSpaceMembers('cmy_1', 'spc_1', { page: 1, pageSize: 20 }, student),
    ];
    const messages = async (service: typeof svc) =>
      Promise.all(
        paths(service).map((run) =>
          run.then(
            () => null,
            (error: unknown) => (error instanceof NotFoundError ? error.message : error),
          ),
        ),
      );
    expect(await messages(svc)).toEqual(await messages(missing.svc));
  });

  it('invites a community member and rejects a second row', async () => {
    const repo = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'requested' }),
    });
    const { svc } = build(repo, inviteContent());
    await expect(svc.invite('cmy_1', 'spc_1', 'ou_member', owner)).rejects.toBeInstanceOf(
      ConflictError,
    );
    const open = build(fakeRepo(), inviteContent());
    const row = await open.svc.invite('cmy_1', 'spc_1', 'ou_member', moderator);
    expect(row).toMatchObject({ status: 'invited', source: 'invite' });
  });

  it('refuses an invite from a student or for someone who is not a member', async () => {
    const { svc } = build(
      fakeRepo({ findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'active' }) }),
      inviteContent(),
    );
    await expect(svc.invite('cmy_1', 'spc_1', 'ou_other', student)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const outsider = build(
      fakeRepo({ hasCommunityAccess: vi.fn().mockResolvedValue(false) }),
      inviteContent(),
    );
    await expect(outsider.svc.invite('cmy_1', 'spc_1', 'ou_other', owner)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('accepts an invitation when the space has room and records the previous status', async () => {
    const repo = fakeRepo({
      findSpaceMember: vi
        .fn()
        .mockResolvedValue({ ...MEMBER, status: 'invited', source: 'invite' }),
    });
    const { svc, appended } = build(repo, inviteContent());
    const row = await svc.accept('cmy_1', 'spc_1', student);
    expect(repo.lockCapacity).toHaveBeenCalledWith('org-1', 'spc_1');
    expect(row.status).toBe('active');
    expect(appended[0]).toMatchObject({
      type: 'entitlement.space_member.updated',
      metadata: { actorId: 'ou_member', previousStatus: 'invited' },
    });
  });

  it('rejects acceptance when the space is full', async () => {
    const repo = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'invited' }),
      countActiveSpaceMembers: vi.fn().mockResolvedValue(2),
    });
    const { svc, appended } = build(
      repo,
      fakeContent({
        getSpace: vi.fn().mockResolvedValue({ ...SPACE, accessRule: 'by_invite', capacity: 2 }),
      }),
    );
    await expect(svc.accept('cmy_1', 'spc_1', student)).rejects.toThrow('This space is full');
    expect(repo.countActiveSpaceMembers).toHaveBeenCalledWith(
      'org-1',
      'spc_1',
      ['cmy_1'],
      ['ou_owner', 'ou_mod'],
    );
    expect(appended).toEqual([]);
    expect(repo.updateSpaceMemberStatus).not.toHaveBeenCalled();
  });

  it('approves a request and declines one by deleting it', async () => {
    const requested = { ...MEMBER, status: 'requested' as const };
    const repo = fakeRepo({ findSpaceMember: vi.fn().mockResolvedValue(requested) });
    const approved = build(repo);
    const row = await approved.svc.approve('cmy_1', 'spc_1', 'ou_member', owner);
    expect(row.status).toBe('active');
    expect(approved.appended[0]).toMatchObject({
      metadata: { previousStatus: 'requested' },
    });
    const declined = build(repo);
    const gone = await declined.svc.decline('cmy_1', 'spc_1', 'ou_member', moderator);
    expect(gone.status).toBe('requested');
    expect(repo.deleteSpaceMember).toHaveBeenCalledWith('org-1', 'spm_1');
    expect(declined.appended[0]).toMatchObject({
      type: 'entitlement.space_member.deleted',
      metadata: { actorId: 'ou_mod', previousStatus: 'requested' },
    });
  });

  it('lets the invited person refuse and an active member leave', async () => {
    const invited = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'invited' }),
    });
    const refusal = build(invited, inviteContent());
    await refusal.svc.refuse('cmy_1', 'spc_1', student);
    expect(refusal.appended[0]).toMatchObject({
      type: 'entitlement.space_member.deleted',
      metadata: { previousStatus: 'invited' },
    });
    const active = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'active' }),
    });
    const left = build(active);
    await left.svc.leave('cmy_1', 'spc_1', student);
    expect(left.appended[0]).toMatchObject({ metadata: { previousStatus: 'active' } });
  });

  it('removes a member by revoking the row', async () => {
    const repo = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'active' }),
    });
    const { svc, appended } = build(repo);
    const row = await svc.remove('cmy_1', 'spc_1', 'ou_member', owner);
    expect(row.status).toBe('revoked');
    expect(repo.deleteSpaceMember).not.toHaveBeenCalled();
    expect(appended[0]).toMatchObject({
      type: 'entitlement.space_member.updated',
      data: expect.objectContaining({ status: 'revoked' }),
      metadata: { previousStatus: 'active' },
    });
  });

  it('refuses a removal in an all-members space', async () => {
    const repo = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'active' }),
    });
    const allMembers = { ...SPACE, accessRule: 'all_members' as const, capacity: null };
    const before = build(repo, fakeContent({ getSpace: vi.fn().mockResolvedValue(allMembers) }));
    await expect(before.svc.remove('cmy_1', 'spc_1', 'ou_member', owner)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(repo.lockCapacity).not.toHaveBeenCalled();
    expect(repo.updateSpaceMemberStatus).not.toHaveBeenCalled();
    expect(before.appended).toEqual([]);
  });

  it('removes under the space lock, taken before the row is read', async () => {
    const repo = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'active' }),
    });
    const { svc } = build(repo);
    await svc.remove('cmy_1', 'spc_1', 'ou_member', owner);
    const lock = vi.mocked(repo.lockCapacity).mock.invocationCallOrder[0]!;
    const row = vi.mocked(repo.lockSpaceMember).mock.invocationCallOrder.at(-1)!;
    expect(repo.lockCapacity).toHaveBeenCalledWith('org-1', 'spc_1');
    expect(lock).toBeLessThan(row);
  });

  it('adds a person directly when the space has room', async () => {
    const { svc, appended } = build();
    const row = await svc.addSpaceMember('cmy_1', 'spc_1', 'ou_member', owner);
    expect(row).toMatchObject({ status: 'active', source: 'manual' });
    expect(appended[0]).toMatchObject({ type: 'entitlement.space_member.created' });
  });

  it('counts a capped space under its lock with what opens the community, read from content before the transaction', async () => {
    let inTx = false;
    const reads: boolean[] = [];
    const content = fakeContent({
      getSpace: vi.fn().mockResolvedValue({ ...SPACE, capacity: 5 }),
      listCommunitiesWithBundles: vi.fn(async () => {
        reads.push(inTx);
        return [
          { orgId: 'org-1', id: 'cmy_1', status: 'published' as const, bundleIds: ['bnd_1'] },
        ];
      }),
    });
    const repo = fakeRepo({ findSpaceMember: vi.fn().mockResolvedValue(null) });
    const svc = new EntitlementsServiceImpl({
      repo,
      content,
      fileUrls: FILE_URLS,
      permissions: fakePermissions(),
      uow: {
        run: async (fn) => {
          inTx = true;
          try {
            return await fn({ entitlements: repo, outbox: { append: async () => {} } });
          } finally {
            inTx = false;
          }
        },
      },
    });
    await svc.addSpaceMember('cmy_1', 'spc_1', 'ou_member', owner);
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((read) => !read)).toBe(true);
    const lock = vi.mocked(repo.lockCapacity).mock.invocationCallOrder[0]!;
    const count = vi.mocked(repo.countActiveSpaceMembers).mock.invocationCallOrder[0]!;
    expect(lock).toBeLessThan(count);
    expect(repo.countActiveSpaceMembers).toHaveBeenCalledWith(
      'org-1',
      'spc_1',
      ['cmy_1', 'bnd_1'],
      ['ou_owner', 'ou_mod'],
    );
  });
});

describe('expireDue', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  const grant = { ...SAMPLE, id: 'ent_1', expiresAt: new Date('2026-05-01T00:00:00Z') };

  it('claims an expiry notice per term and emits entitlement.expired only for a claimed one', async () => {
    const repo = fakeRepo({
      listGrantsExpiredBy: vi.fn().mockResolvedValue([grant, { ...grant, id: 'ent_2' }]),
      claimNotice: vi.fn(async (_orgId, notice) => notice.entitlementId === 'ent_1'),
    });
    const { svc, appended } = build(repo);
    await svc.expireDueGrants(now);
    expect(appended).toEqual([
      expect.objectContaining({
        type: 'entitlement.expired',
        data: expect.objectContaining({ id: 'ent_1' }),
      }),
    ]);
    expect(appended[0]).not.toHaveProperty('metadata');
    expect(repo.claimNotice).toHaveBeenCalledWith(
      'org-1',
      { kind: 'expired', entitlementId: 'ent_1', expiresAt: grant.expiresAt },
      now,
    );
  });

  it('emits ending_soon once per community a grant opens, keyed by the term', async () => {
    const bundle = {
      ...SAMPLE,
      id: 'ent_b',
      contentId: null,
      bundleId: 'bnd_1',
      expiresAt: new Date('2026-06-04T00:00:00Z'),
    };
    const repo = fakeRepo({
      listGrantsEndingBetween: vi.fn().mockResolvedValue([
        { grant: bundle, communityId: 'cmy_1' },
        { grant: bundle, communityId: 'cmy_2' },
      ]),
      claimNotice: vi.fn(
        async (_orgId, notice) => notice.kind === 'ending_soon' && notice.communityId === 'cmy_1',
      ),
    });
    const { svc, appended, content } = build(repo);
    await svc.expireDueGrants(now);
    expect(content.listCommunitiesWithBundles).toHaveBeenCalledWith(['org-1'], {
      status: 'published',
    });
    expect(repo.listGrantsEndingBetween).toHaveBeenCalledWith(
      'org-1',
      [{ orgId: 'org-1', id: 'cmy_1', status: 'published', bundleIds: [] }],
      now,
      new Date('2026-06-08T00:00:00Z'),
      100,
      undefined,
    );
    expect(repo.claimNotice).toHaveBeenCalledWith(
      'org-1',
      {
        kind: 'ending_soon',
        entitlementId: 'ent_b',
        communityId: 'cmy_1',
        expiresAt: bundle.expiresAt,
      },
      now,
    );
    expect(appended).toEqual([
      expect.objectContaining({
        type: 'entitlement.ending_soon',
        data: expect.objectContaining({
          id: 'ent_b',
          contentId: null,
          bundleId: 'bnd_1',
          communityId: 'cmy_1',
        }),
      }),
    ]);
  });

  it('works expired grants in bounded batches after the last grant of the previous one', async () => {
    const first = Array.from({ length: 100 }, (_, i) => ({
      ...grant,
      id: `ent_${String(i).padStart(3, '0')}`,
    }));
    const listGrantsExpiredBy = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce([{ ...grant, id: 'ent_100' }]);
    const repo = fakeRepo({ listGrantsExpiredBy });
    const { svc, appended } = build(repo);
    await svc.expireDueGrants(now);
    expect(listGrantsExpiredBy).toHaveBeenCalledTimes(2);
    expect(listGrantsExpiredBy).toHaveBeenNthCalledWith(1, 'org-1', now, 100, undefined);
    expect(listGrantsExpiredBy).toHaveBeenNthCalledWith(2, 'org-1', now, 100, 'ent_099');
    expect(appended).toHaveLength(101);
  });

  it('appends nothing when every notice was already claimed', async () => {
    const repo = fakeRepo({
      listGrantsExpiredBy: vi.fn().mockResolvedValue([grant]),
      claimNotice: vi.fn().mockResolvedValue(false),
    });
    const { svc, append } = build(repo);
    await svc.expireDueGrants(now);
    expect(append).not.toHaveBeenCalled();
  });

  it('expires due grants org by org across every org with due notices', async () => {
    const repo = fakeRepo({
      orgIdsWithDueNotices: vi.fn().mockResolvedValue(['org-1', 'org-2']),
      listGrantsExpiredBy: vi.fn(async (orgId: string) =>
        orgId === 'org-2' ? [{ ...grant, orgId, id: 'ent_2' }] : [grant],
      ),
    });
    const { svc, appended } = build(repo);
    await svc.expireDueGrants(now);
    expect(repo.orgIdsWithDueNotices).toHaveBeenCalledWith(now, new Date('2026-06-08T00:00:00Z'), [
      { orgId: 'org-1', id: 'cmy_1', status: 'published', bundleIds: [] },
    ]);
    expect(appended.map((event) => [event.type, event.orgId])).toEqual([
      ['entitlement.expired', 'org-1'],
      ['entitlement.expired', 'org-2'],
    ]);
  });

  it('finds the orgs with due notices from the published communities of the orgs with ending grants', async () => {
    const repo = fakeRepo({
      orgIdsWithGrantsEndingBetween: vi.fn().mockResolvedValue(['org-1', 'org-2']),
      orgIdsWithDueNotices: vi.fn().mockResolvedValue([]),
    });
    const communities = [
      { orgId: 'org-1', id: 'cmy_1', status: 'published' as const, bundleIds: ['bnd_1'] },
    ];
    const content = fakeContent({
      listCommunitiesWithBundles: vi.fn().mockResolvedValue(communities),
    });
    const { svc } = build(repo, content);
    await svc.expireDueGrants(now);
    const until = new Date('2026-06-08T00:00:00Z');
    expect(repo.orgIdsWithGrantsEndingBetween).toHaveBeenCalledWith(now, until);
    expect(content.listCommunitiesWithBundles).toHaveBeenCalledWith(['org-1', 'org-2'], {
      status: 'published',
    });
    expect(repo.orgIdsWithDueNotices).toHaveBeenCalledWith(now, until, communities);
    expect(repo.listGrantsExpiredBy).not.toHaveBeenCalled();
  });

  it('lists no ending grants in an org without a published community', async () => {
    const repo = fakeRepo();
    const content = fakeContent({ listCommunitiesWithBundles: vi.fn().mockResolvedValue([]) });
    const { svc } = build(repo, content);
    await svc.expireDueGrants(now);
    expect(repo.listGrantsExpiredBy).toHaveBeenCalled();
    expect(repo.listGrantsEndingBetween).not.toHaveBeenCalled();
  });

  it('keeps going past an org that fails, then fails the run so it is retried', async () => {
    const repo = fakeRepo({
      orgIdsWithDueNotices: vi.fn().mockResolvedValue(['org-1', 'org-2']),
      listGrantsExpiredBy: vi.fn(async (orgId: string) => {
        if (orgId === 'org-1') {
          throw new Error('db down');
        }
        return [{ ...grant, orgId, id: 'ent_2' }];
      }),
    });
    const { svc, appended } = build(repo);
    await expect(svc.expireDueGrants(now)).rejects.toThrow(
      'due grants of 1 orgs could not be expired',
    );
    expect(appended.map((event) => event.orgId)).toEqual(['org-2']);
  });
});

describe('membership among many', () => {
  it('keeps grant holders and holders of communities:read as members', async () => {
    const repo = fakeRepo({
      accessAmong: vi.fn().mockResolvedValue([
        { orgUserId: 'ou_owner', granted: false, activeInSpace: false },
        { orgUserId: 'ou_member', granted: true, activeInSpace: false },
        { orgUserId: 'ou_mod', granted: false, activeInSpace: false },
      ]),
    });
    const { svc } = build(repo);
    await expect(
      svc.communityMembersAmong('org-1', 'cmy_1', ['ou_owner', 'ou_member', 'ou_mod']),
    ).resolves.toEqual(['ou_owner', 'ou_member']);
    expect(repo.accessAmong).toHaveBeenCalledWith('org-1', ['cmy_1'], null, [
      'ou_owner',
      'ou_member',
      'ou_mod',
    ]);
  });

  it('answers who can open a space under the space-open rule', async () => {
    const repo = fakeRepo({
      accessAmong: vi.fn().mockResolvedValue([
        { orgUserId: 'ou_owner', granted: false, activeInSpace: false },
        { orgUserId: 'ou_joined', granted: true, activeInSpace: true },
        { orgUserId: 'ou_asked', granted: true, activeInSpace: false },
        { orgUserId: 'ou_mod', granted: true, activeInSpace: false },
        { orgUserId: 'ou_lapsed', granted: false, activeInSpace: true },
      ]),
    });
    const { svc } = build(repo);
    await expect(
      svc.spaceOpenersAmong('org-1', 'spc_1', [
        'ou_owner',
        'ou_joined',
        'ou_asked',
        'ou_mod',
        'ou_lapsed',
      ]),
    ).resolves.toEqual(['ou_owner', 'ou_joined', 'ou_mod']);
    expect(repo.accessAmong).toHaveBeenCalledWith('org-1', ['cmy_1'], 'spc_1', expect.any(Array));
  });

  it('asks nothing for an empty list', async () => {
    const { svc, repo } = build();
    await expect(svc.communityMembersAmong('org-1', 'cmy_1', [])).resolves.toEqual([]);
    await expect(svc.spaceOpenersAmong('org-1', 'spc_1', [])).resolves.toEqual([]);
    expect(repo.accessAmong).not.toHaveBeenCalled();
  });
});

describe('open spaces', () => {
  it('returns the spaces a member can open, not their ids', async () => {
    const open = { ...SPACE, id: 'spc_open', accessRule: 'all_members' as const };
    const joined = { ...SPACE, id: 'spc_joined', accessRule: 'by_invite' as const };
    const repo = fakeRepo({ activeSpaceIds: vi.fn().mockResolvedValue(['spc_joined']) });
    const { svc } = build(
      repo,
      fakeContent({ listSpaces: vi.fn().mockResolvedValue([open, joined, SPACE]) }),
    );
    await expect(svc.openSpacesFor('cmy_1', student)).resolves.toEqual([open, joined]);
  });

  it('ignores space-member rows in an all-members space', async () => {
    const open = { ...SPACE, accessRule: 'all_members' as const };
    const repo = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'revoked' }),
    });
    const { svc } = build(repo, fakeContent({ getSpace: vi.fn().mockResolvedValue(open) }));
    await expect(svc.canOpenSpace('spc_1', student)).resolves.toBe(true);
  });

  it('loads the space once when listing its members', async () => {
    const content = fakeContent({
      getSpace: vi.fn().mockResolvedValue({ ...SPACE, accessRule: 'all_members' }),
    });
    const { svc } = build(fakeRepo(), content);
    await svc.listSpaceMembers('cmy_1', 'spc_1', { page: 1, pageSize: 20 }, student);
    expect(content.getSpace).toHaveBeenCalledTimes(1);
  });
});

describe('space member transitions', () => {
  function tracked(row: SpaceMember | null) {
    let inTx = false;
    const lockedInTx: boolean[] = [];
    const repo = fakeRepo({
      lockSpaceMember: vi.fn(async () => {
        lockedInTx.push(inTx);
        return row;
      }),
      findSpaceMember: vi.fn().mockResolvedValue(null),
    });
    const appended: NewDomainEvent[] = [];
    const uow: EntitlementsUnitOfWork = {
      run: async (fn) => {
        inTx = true;
        try {
          return await fn({
            entitlements: repo,
            outbox: {
              append: async (events) => {
                appended.push(...events);
              },
            },
          });
        } finally {
          inTx = false;
        }
      },
    };
    const svc = new EntitlementsServiceImpl({
      repo,
      content: fakeContent(),
      fileUrls: FILE_URLS,
      permissions: fakePermissions(),
      uow,
    });
    return { svc, repo, appended, lockedInTx };
  }

  it('reads the row under lock inside the transaction when approving', async () => {
    const { svc, lockedInTx } = tracked({ ...MEMBER, status: 'requested' });
    await svc.approve('cmy_1', 'spc_1', 'ou_member', owner);
    expect(lockedInTx).toEqual([true]);
  });

  it('refuses a second approval and emits nothing', async () => {
    const { svc, repo, appended } = tracked({ ...MEMBER, status: 'active' });
    await expect(svc.approve('cmy_1', 'spc_1', 'ou_member', owner)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(repo.updateSpaceMemberStatus).not.toHaveBeenCalled();
    expect(appended).toEqual([]);
  });

  it('refuses a decline once the request was approved', async () => {
    const { svc, repo, appended, lockedInTx } = tracked({ ...MEMBER, status: 'active' });
    await expect(svc.decline('cmy_1', 'spc_1', 'ou_member', owner)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(lockedInTx).toEqual([true]);
    expect(repo.deleteSpaceMember).not.toHaveBeenCalled();
    expect(appended).toEqual([]);
  });

  it('refuses a removal of a row that is gone', async () => {
    const { svc, appended } = tracked(null);
    await expect(svc.remove('cmy_1', 'spc_1', 'ou_member', owner)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(appended).toEqual([]);
  });

  it('refuses to approve a requester who no longer holds a grant', async () => {
    const repo = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'requested' }),
      hasCommunityAccess: vi.fn(async (_orgId, orgUserId: string) => orgUserId !== 'ou_member'),
    });
    const { svc, appended } = build(repo);
    await expect(svc.approve('cmy_1', 'spc_1', 'ou_member', moderator)).rejects.toThrow(
      'That person is not a member of this community',
    );
    expect(appended).toEqual([]);
  });
});

describe('access rule of the space', () => {
  it('refuses an invitation or an acceptance in a by-request space', async () => {
    const repo = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'invited' }),
    });
    const { svc, appended } = build(repo);
    await expect(svc.invite('cmy_1', 'spc_1', 'ou_member', owner)).rejects.toThrow(
      'This space is by request',
    );
    await expect(svc.accept('cmy_1', 'spc_1', student)).rejects.toThrow('This space is by request');
    expect(appended).toEqual([]);
  });

  it('refuses an approval in a by-invite space', async () => {
    const repo = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'requested' }),
    });
    const { svc, appended } = build(repo, inviteContent());
    await expect(svc.approve('cmy_1', 'spc_1', 'ou_member', owner)).rejects.toThrow(
      'This space is by invitation',
    );
    expect(appended).toEqual([]);
  });

  it('takes the space lock before reading the row when accepting', async () => {
    const repo = fakeRepo({
      findSpaceMember: vi.fn().mockResolvedValue({ ...MEMBER, status: 'invited' }),
    });
    const { svc } = build(repo, inviteContent());
    await svc.accept('cmy_1', 'spc_1', student);
    const lock = vi.mocked(repo.lockCapacity).mock.invocationCallOrder[0]!;
    const row = vi.mocked(repo.lockSpaceMember).mock.invocationCallOrder.at(-1)!;
    expect(lock).toBeLessThan(row);
  });
});

describe('grant from an automation', () => {
  const input = { orgUserId: 's1', contentId: 'c1', expiresAt: new Date('2026-09-01T00:00:00Z') };

  it('grants as the system actor with source automation and no actor in the metadata', async () => {
    const { svc, repo, appended } = build(fakeRepo({ lockGrant: vi.fn().mockResolvedValue(null) }));
    await svc.grant(input, SYSTEM);
    expect(repo.insert).toHaveBeenCalledWith('org-1', { ...input, source: 'automation' });
    expect(appended).toEqual([
      expect.objectContaining({ type: 'entitlement.created', metadata: {} }),
    ]);
  });

  it('grants a revoked grant again, with the new expiry', async () => {
    const { svc, repo } = build(
      fakeRepo({ lockGrant: vi.fn().mockResolvedValue({ ...SAMPLE, status: 'revoked' }) }),
    );
    await svc.grant(input, SYSTEM);
    expect(repo.insert).toHaveBeenCalledWith('org-1', { ...input, source: 'automation' });
  });
});

describe('permission checks', () => {
  const nobody = actorWith({ id: 'ou_nobody', orgId: 'org-1' });
  const input = { orgUserId: 's1', contentId: 'c1', expiresAt: null };

  it('refuses grant and revoke without access:write', async () => {
    const { svc, append } = build();
    const reader = actorWith({ orgId: 'org-1', org: ['access:read'] });
    await expect(svc.grant(input, nobody)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.grant(input, reader)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.revoke({ orgUserId: 's1', contentId: 'c1' }, reader)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(svc.revoke({ orgUserId: 's1', bundleId: 'b1' }, reader)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(append).not.toHaveBeenCalled();
  });

  it('refuses every method a person can call to an actor who holds nothing', async () => {
    const { svc, repo, append } = build(
      fakeRepo({ findSpaceMember: vi.fn().mockResolvedValue(MEMBER) }),
      inviteContent(),
    );
    const calls: Record<string, () => Promise<unknown>> = {
      list: () => svc.list({ page: 1, pageSize: 20 }, nobody),
      revoke: () => svc.revoke({ orgUserId: 's1', contentId: 'c1' }, nobody),
      invite: () => svc.invite('cmy_1', 'spc_1', 'ou_member', nobody),
      addSpaceMember: () => svc.addSpaceMember('cmy_1', 'spc_1', 'ou_member', nobody),
      approve: () => svc.approve('cmy_1', 'spc_1', 'ou_member', nobody),
      decline: () => svc.decline('cmy_1', 'spc_1', 'ou_member', nobody),
      remove: () => svc.remove('cmy_1', 'spc_1', 'ou_member', nobody),
    };
    for (const [name, call] of Object.entries(calls)) {
      await expect(call(), name).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect(append).not.toHaveBeenCalled();
    expect(repo.list).not.toHaveBeenCalled();
    expect(repo.insertSpaceMember).not.toHaveBeenCalled();
  });

  it('refuses an Instructor on one course every grant action', async () => {
    const { svc, append } = build();
    const james = actorWith({
      id: 'ou_james',
      orgId: 'org-1',
      content: { crs_1: ['courses:read', 'courses:write', 'courses:moderate', 'progress:read'] },
    });
    const own = { orgUserId: 's1', contentId: 'crs_1', expiresAt: null };
    await expect(svc.grant(own, james)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.revoke({ orgUserId: 's1', contentId: 'crs_1' }, james)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(svc.list({ page: 1, pageSize: 20 }, james)).rejects.toBeInstanceOf(ForbiddenError);
    expect(append).not.toHaveBeenCalled();
  });

  it('lets the system actor give a grant, as automations do', async () => {
    const { svc } = build();
    await expect(svc.grant(input, SYSTEM)).resolves.toMatchObject({ id: 'e1' });
  });

  it('refuses grant and revoke on content that is not an event before saying whether it exists', async () => {
    for (const type of ['course', null] as const) {
      const { svc } = build(
        fakeRepo(),
        fakeContent({ contentTypeOf: vi.fn().mockResolvedValue(type) }),
      );
      await expect(svc.grant(input, nobody)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(svc.revoke({ orgUserId: 's1', contentId: 'c1' }, nobody)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    }
  });

  it('lists every grant with access:read and refuses without it', async () => {
    const { svc, repo } = build();
    const reader = actorWith({ orgId: 'org-1', org: ['access:read'] });
    await expect(svc.list({ page: 1, pageSize: 20 }, reader)).resolves.toMatchObject({ total: 1 });
    await expect(svc.list({ page: 1, pageSize: 20 }, nobody)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(repo.list).toHaveBeenCalledTimes(1);
  });

  it('lists the grants of a product with access:read and refuses someone who only reads the product', async () => {
    const { svc } = build();
    const reader = actorWith({ orgId: 'org-1', org: ['access:read'] });
    const author = actorWith({ orgId: 'org-1', content: { dl_1: ['downloads:read'] } });
    const query = { page: 1, pageSize: 20 };
    await expect(svc.list({ ...query, contentId: 'dl_1' }, reader)).resolves.toMatchObject({
      total: 1,
    });
    await expect(svc.list(query, reader)).resolves.toMatchObject({ total: 1 });
    await expect(svc.list({ ...query, contentId: 'dl_1' }, author)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('names the people on grant rows only for an actor who may see them', async () => {
    const { svc, repo } = build();
    const query = { page: 1, pageSize: 20 };
    const reader = actorWith({ orgId: 'org-1', org: ['access:read'] });
    const instructor = actorWith({
      orgId: 'org-1',
      org: ['access:read'],
      content: { crs_1: ['progress:read'] },
    });
    const peopleReader = actorWith({ orgId: 'org-1', org: ['access:read', 'people:read'] });
    const named = async (q: typeof query & { contentId?: string }, actor: Actor) =>
      (await svc.list(q, actor)).rows[0]?.person.firstName ?? null;
    expect([
      await named(query, reader),
      await named({ ...query, contentId: 'crs_1' }, reader),
      await named({ ...query, contentId: 'crs_1' }, instructor),
      await named(query, instructor),
      await named(query, peopleReader),
    ]).toEqual([null, null, 'First s1', null, 'First s1']);
    expect(vi.mocked(repo.list).mock.calls.map((call) => call[1].people)).toEqual([
      false,
      false,
      true,
      false,
      true,
    ]);
  });

  it('carries the person and the product from the one list read, the title only for a reader of the product', async () => {
    const rows: GrantListRow[] = [
      LISTED,
      {
        ...LISTED,
        id: 'e2',
        contentId: null,
        bundleId: 'b1',
        target: { type: 'bundle', id: 'b1', title: 'Title b1' },
      },
      { ...LISTED, id: 'e3', orgUserId: 's2', profile: profileOf('s2') },
    ];
    const { svc, content } = build(
      fakeRepo({ list: vi.fn().mockResolvedValue({ rows, total: 3, page: 1, pageSize: 20 }) }),
    );
    const reader = actorWith({
      orgId: 'org-1',
      org: ['access:read', 'people:read', 'courses:read', 'bundles:read'],
    });
    const page = await svc.list({ page: 1, pageSize: 20 }, reader);
    expect(page.rows.map((row) => [row.id, row.person.firstName, row.target])).toEqual([
      ['e1', 'First s1', { type: 'course', id: 'c1', title: 'Title c1' }],
      ['e2', 'First s1', { type: 'bundle', id: 'b1', title: 'Title b1' }],
      ['e3', 'First s2', { type: 'course', id: 'c1', title: 'Title c1' }],
    ]);
    expect(page.rows[0]).not.toHaveProperty('profile');
    const blind = actorWith({ orgId: 'org-1', org: ['access:read'] });
    expect(
      (await svc.list({ page: 1, pageSize: 20 }, blind)).rows.map((row) => row.target),
    ).toEqual([
      { type: 'course', id: 'c1', title: null },
      { type: 'bundle', id: 'b1', title: null },
      { type: 'course', id: 'c1', title: null },
    ]);
    expect(content.listContentTitles).not.toHaveBeenCalled();
  });

  it('shows an invited holder by the invite email only', async () => {
    const invited = profileOf('s1', {
      status: 'invited',
      firstName: null,
      lastName: null,
      email: 'invite@example.com',
    });
    const { svc } = build(
      fakeRepo({
        list: vi.fn().mockResolvedValue({
          rows: [{ ...LISTED, profile: invited }],
          total: 1,
          page: 1,
          pageSize: 20,
        }),
      }),
    );
    const reader = actorWith({ orgId: 'org-1', org: ['access:read', 'people:read'] });
    const [row] = (await svc.list({ page: 1, pageSize: 20 }, reader)).rows;
    expect(row?.person).toEqual({
      id: 's1',
      firstName: null,
      lastName: null,
      email: 'invite@example.com',
      image: null,
    });
  });

  it('hands search, type and sort to the one list read with what the caller may see', async () => {
    const { svc, repo, content } = build();
    const reader = actorWith({
      orgId: 'org-1',
      org: ['access:read', 'bundles:read'],
      content: { crs_1: ['courses:read'] },
    });
    const peopleReader = actorWith({ orgId: 'org-1', org: ['access:read', 'people:read'] });
    await svc.list({ page: 1, pageSize: 20, search: ' emma ', sort: '-name' }, peopleReader);
    await svc.list({ page: 1, pageSize: 20, search: 'emma', type: 'event', sort: 'title' }, reader);
    expect(vi.mocked(repo.list).mock.calls.map((call) => call[1])).toEqual([
      {
        page: 1,
        pageSize: 20,
        search: ' emma ',
        sort: '-name',
        people: true,
        readable: {
          course: { org: false, content: [] },
          download: { org: false, content: [] },
          community: { org: false, content: [] },
          event: { org: false, content: [] },
          bundle: false,
        },
      },
      {
        page: 1,
        pageSize: 20,
        search: 'emma',
        type: 'event',
        sort: 'title',
        people: false,
        readable: {
          course: { org: false, content: ['crs_1'] },
          download: { org: false, content: [] },
          community: { org: false, content: [] },
          event: { org: false, content: [] },
          bundle: true,
        },
      },
    ]);
    expect(content.listContentTitles).not.toHaveBeenCalled();
  });

  it("lists a course's learners with progress:read on that course only", async () => {
    const { svc, repo } = build();
    const james = actorWith({ orgId: 'org-1', content: { crs_1: ['progress:read'] } });
    const query = { page: 1, pageSize: 20 };
    await expect(svc.list({ ...query, contentId: 'crs_1' }, james)).resolves.toMatchObject({
      total: 1,
    });
    await expect(svc.list({ ...query, contentId: 'crs_2' }, james)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(svc.list(query, james)).rejects.toBeInstanceOf(ForbiddenError);
    expect(repo.list).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ ...query, contentId: 'crs_1', people: true }),
    );
  });

  it('refuses progress:read on the org for an item that is not a course', async () => {
    const { svc } = build(
      fakeRepo(),
      fakeContent({ contentTypeOf: vi.fn().mockResolvedValue('download') }),
    );
    const viewer = actorWith({ orgId: 'org-1', org: ['progress:read'] });
    await expect(
      svc.list({ page: 1, pageSize: 20, contentId: 'dl_1' }, viewer),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('needs communities:moderate on that community, as its member, to manage space members', async () => {
    const elsewhere = actorWith({
      id: 'ou_mod',
      orgId: 'org-1',
      content: { cmy_2: ['communities:moderate'] },
    });
    const open = build(fakeRepo({ findSpaceMember: vi.fn().mockResolvedValue(null) }));
    await expect(
      open.svc.addSpaceMember('cmy_1', 'spc_1', 'ou_member', student),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      open.svc.addSpaceMember('cmy_1', 'spc_1', 'ou_member', elsewhere),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      open.svc.addSpaceMember('cmy_1', 'spc_1', 'ou_member', moderator),
    ).resolves.toMatchObject({ status: 'active' });
    const outside = build(
      fakeRepo({
        findSpaceMember: vi.fn().mockResolvedValue(null),
        hasCommunityAccess: vi.fn(async (_o, id) => id !== 'ou_mod'),
      }),
    );
    await expect(
      outside.svc.addSpaceMember('cmy_1', 'spc_1', 'ou_member', moderator),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('opening every space', () => {
  it('is communities:read on the community, or communities:moderate as its member', async () => {
    const { svc } = build(
      fakeRepo({ hasCommunityAccess: vi.fn(async (_o, id) => id === 'ou_mod') }),
    );
    const reader = actorWith({ orgId: 'org-1', content: { cmy_1: ['communities:read'] } });
    const lapsedMod = actorWith({
      id: 'ou_lapsed',
      orgId: 'org-1',
      content: { cmy_1: ['communities:moderate'] },
    });
    await expect(svc.opensEverySpace(reader, 'cmy_1')).resolves.toBe(true);
    await expect(svc.opensEverySpace(reader, 'cmy_2')).resolves.toBe(false);
    await expect(svc.opensEverySpace(moderator, 'cmy_1')).resolves.toBe(true);
    await expect(svc.opensEverySpace(moderator, 'cmy_2')).resolves.toBe(false);
    await expect(svc.opensEverySpace(lapsedMod, 'cmy_1')).resolves.toBe(false);
    await expect(svc.opensEverySpace(student, 'cmy_1')).resolves.toBe(false);
  });

  it('holds no place: no request, acceptance, refusal or departure', async () => {
    const reader = actorWith({ orgId: 'org-1', content: { cmy_1: ['communities:read'] } });
    const { svc, append } = build();
    const invited = build(fakeRepo(), inviteContent());
    await expect(svc.requestJoin('cmy_1', 'spc_1', reader)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.requestJoin('cmy_1', 'spc_1', moderator)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(invited.svc.accept('cmy_1', 'spc_1', reader)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(invited.svc.refuse('cmy_1', 'spc_1', moderator)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(svc.leave('cmy_1', 'spc_1', reader)).rejects.toBeInstanceOf(ForbiddenError);
    expect(append).not.toHaveBeenCalled();
  });

  it('refuses inviting or adding someone who opens every space', async () => {
    const invited = build(
      fakeRepo({ findSpaceMember: vi.fn().mockResolvedValue(null) }),
      inviteContent(),
    );
    await expect(invited.svc.invite('cmy_1', 'spc_1', 'ou_mod', owner)).rejects.toThrow(
      'That person opens every space in this community and holds no place in them',
    );
    await expect(
      invited.svc.addSpaceMember('cmy_1', 'spc_1', 'ou_owner', moderator),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('ignores the place rows of someone who opens every space', async () => {
    const repo = fakeRepo({
      listSpaceMembersFor: vi.fn().mockResolvedValue([{ ...MEMBER, status: 'active' }]),
    });
    const { svc } = build(repo);
    await expect(svc.spaceStandings('cmy_1', moderator)).resolves.toEqual({});
    await expect(svc.spaceStandings('cmy_1', student)).resolves.toEqual({
      spc_1: 'active',
    });
  });

  it('leaves those who open every space out of the counts', async () => {
    const { svc, repo } = build();
    await expect(svc.everySpaceOpeners('org-1', 'cmy_1')).resolves.toEqual(['ou_owner', 'ou_mod']);
    await svc.countActiveSpaceMembers('org-1', 'spc_1');
    expect(repo.countActiveSpaceMembers).toHaveBeenCalledWith(
      'org-1',
      'spc_1',
      ['cmy_1'],
      ['ou_owner', 'ou_mod'],
    );
  });
});

describe('holders passed to the repository', () => {
  it('passes the holders of communities:read as members of the community', async () => {
    const { svc, repo, permissions } = build();
    await svc.communityMemberIds('org-1', 'cmy_1');
    expect(permissions.holders).toHaveBeenCalledWith('org-1', 'communities:read', 'cmy_1');
    expect(repo.communityMemberIds).toHaveBeenCalledWith('org-1', ['cmy_1'], ['ou_owner']);
  });

  it('passes the community and the bundles that hold it as what opens it, and nothing for an unpublished one', async () => {
    const content = fakeContent({
      listCommunitiesWithBundles: vi
        .fn()
        .mockResolvedValue([
          { orgId: 'org-1', id: 'cmy_1', status: 'published', bundleIds: ['bnd_1', 'bnd_2'] },
        ]),
    });
    const { svc, repo } = build(fakeRepo(), content);
    await svc.communityMemberIds('org-1', 'cmy_1');
    expect(repo.communityMemberIds).toHaveBeenCalledWith(
      'org-1',
      ['cmy_1', 'bnd_1', 'bnd_2'],
      ['ou_owner'],
    );
    const unpublished = build(
      fakeRepo(),
      fakeContent({ listCommunitiesWithBundles: vi.fn().mockResolvedValue([]) }),
    );
    await unpublished.svc.communityMemberIds('org-1', 'cmy_1');
    expect(unpublished.repo.communityMemberIds).toHaveBeenCalledWith('org-1', [], ['ou_owner']);
  });

  it('passes the content and the bundles that hold it when listing who holds it', async () => {
    const content = fakeContent({
      findBundleItems: vi.fn().mockResolvedValue([
        {
          orgId: 'org-1',
          bundleId: 'bnd_1',
          contentId: 'crs_1',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]),
    });
    const { svc, repo } = build(fakeRepo(), content);
    await svc.grantedOrgUserIds('org-1', 'crs_1');
    expect(content.findBundleItems).toHaveBeenCalledWith('org-1', { contentIds: ['crs_1'] });
    expect(repo.grantedOrgUserIds).toHaveBeenCalledWith('org-1', ['crs_1', 'bnd_1']);
  });

  it('counts the people holding a community, through its bundles too, with access:read', async () => {
    const content = fakeContent({
      listCommunitiesWithBundles: vi
        .fn()
        .mockResolvedValue([
          { orgId: 'org-1', id: 'cmy_1', status: 'draft', bundleIds: ['bnd_1'] },
        ]),
    });
    const { svc, repo } = build(fakeRepo(), content);
    const reader = actorWith({ orgId: 'org-1', org: ['access:read'] });
    const host = actorWith({ orgId: 'org-1', content: { cmy_1: ['communities:read'] } });
    await expect(svc.countCommunityMembers('cmy_1', reader)).resolves.toBe(3);
    expect(repo.countGrantHolders).toHaveBeenCalledWith('org-1', ['cmy_1', 'bnd_1']);
    await expect(svc.countCommunityMembers('cmy_1', host)).rejects.toBeInstanceOf(ForbiddenError);
    vi.mocked(content.listCommunitiesWithBundles).mockResolvedValue([]);
    await expect(svc.countCommunityMembers('cmy_1', reader)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('lists the published communities a grant opens, directly or through its bundle', async () => {
    const content = fakeContent({
      listCommunitiesWithBundles: vi.fn().mockResolvedValue([
        { orgId: 'org-1', id: 'cmy_1', status: 'published', bundleIds: [] },
        { orgId: 'org-1', id: 'cmy_2', status: 'published', bundleIds: ['bnd_1'] },
        { orgId: 'org-1', id: 'cmy_3', status: 'published', bundleIds: ['bnd_1', 'bnd_2'] },
      ]),
    });
    const { svc } = build(fakeRepo(), content);
    await expect(
      svc.communitiesOpenedBy('org-1', { contentId: null, bundleId: 'bnd_1' }),
    ).resolves.toEqual(['cmy_2', 'cmy_3']);
    await expect(
      svc.communitiesOpenedBy('org-1', { contentId: 'cmy_1', bundleId: null }),
    ).resolves.toEqual(['cmy_1']);
    await expect(
      svc.communitiesOpenedBy('org-1', { contentId: 'crs_1', bundleId: null }),
    ).resolves.toEqual([]);
    expect(content.listCommunitiesWithBundles).toHaveBeenCalledWith(['org-1'], {
      status: 'published',
    });
  });

  it("lists the published communities a person's grants open", async () => {
    const content = fakeContent({
      listCommunitiesWithBundles: vi.fn().mockResolvedValue([
        { orgId: 'org-1', id: 'cmy_1', status: 'published', bundleIds: [] },
        { orgId: 'org-1', id: 'cmy_2', status: 'published', bundleIds: ['bnd_1'] },
        { orgId: 'org-1', id: 'cmy_3', status: 'published', bundleIds: [] },
      ]),
    });
    const repo = fakeRepo({
      listGrantTargets: vi.fn().mockResolvedValue([
        { contentId: 'cmy_1', bundleId: null },
        { contentId: null, bundleId: 'bnd_1' },
      ]),
    });
    const { svc } = build(repo, content);
    await expect(svc.communityIdsOpenedFor('org-1', 'ou_member')).resolves.toEqual([
      'cmy_1',
      'cmy_2',
    ]);
  });

  it('lists the moderators who are members of the community', async () => {
    const repo = fakeRepo({ hasCommunityAccess: vi.fn(async (_o, id) => id === 'ou_mod') });
    const { svc } = build(repo);
    await expect(svc.communityModeratorIds('org-1', 'cmy_1')).resolves.toEqual([
      'ou_owner',
      'ou_mod',
    ]);
    const lapsed = build(fakeRepo({ hasCommunityAccess: vi.fn().mockResolvedValue(false) }));
    await expect(lapsed.svc.communityModeratorIds('org-1', 'cmy_1')).resolves.toEqual(['ou_owner']);
  });

  it('opens the communities the actor reads, or held through a grant to a published one, or every one on the org', async () => {
    const content = fakeContent({
      listCommunitiesWithBundles: vi.fn().mockResolvedValue([
        { orgId: 'org-1', id: 'cmy_1', status: 'draft', bundleIds: [] },
        { orgId: 'org-1', id: 'cmy_2', status: 'draft', bundleIds: ['bnd_1'] },
        { orgId: 'org-1', id: 'cmy_3', status: 'published', bundleIds: ['bnd_1'] },
        { orgId: 'org-1', id: 'cmy_4', status: 'published', bundleIds: [] },
      ]),
    });
    const repo = fakeRepo({
      listGrantTargets: vi.fn().mockResolvedValue([{ contentId: null, bundleId: 'bnd_1' }]),
    });
    const { svc } = build(repo, content);
    const reader = actorWith({
      id: 'ou_r',
      orgId: 'org-1',
      content: { cmy_1: ['communities:read'] },
    });
    await expect(svc.openCommunityIds(reader)).resolves.toEqual(['cmy_1', 'cmy_3']);
    expect(content.listCommunitiesWithBundles).toHaveBeenCalledWith(['org-1'], {});
    expect(repo.listGrantTargets).toHaveBeenCalledWith('org-1', 'ou_r');
    await expect(svc.openCommunityIds(owner)).resolves.toEqual([
      'cmy_1',
      'cmy_2',
      'cmy_3',
      'cmy_4',
    ]);
    expect(repo.listGrantTargets).toHaveBeenCalledTimes(1);
  });

  it('answers whether a person holds any grant', async () => {
    const { svc, repo } = build();
    await expect(svc.holdsAnyGrant('org-1', 'ou_member')).resolves.toBe(false);
    expect(repo.holdsAnyGrant).toHaveBeenCalledWith('org-1', 'ou_member');
  });
});

describe('a learner with a grant', () => {
  it('requests a place in a space, with every internal read passing the system actor', async () => {
    const { svc, content, permissions } = build();
    const row = await svc.requestJoin('cmy_1', 'spc_1', student);
    expect(row).toMatchObject({ orgUserId: 'ou_member', status: 'requested' });
    expect(content.getSpace).toHaveBeenCalledWith('spc_1', SYSTEM);
    expect(permissions.systemActor).toHaveBeenCalledWith('org-1');
  });
});

describe('grants to an event', () => {
  const sarah = actorWith({ id: 'ou_sarah', orgId: 'org-1', owner: true });
  const tom = actorWith({
    id: 'ou_tom',
    orgId: 'org-1',
    content: { evn_1: ['events:read', 'events:write'] },
  });
  const james = actorWith({ id: 'ou_james', orgId: 'org-1' });
  const checkout = actorWith({ id: 'ou_key', orgId: 'org-1', org: ['access:write'] });
  const register = { orgUserId: 'ou_james', contentId: 'evn_1', expiresAt: null };
  const addEmma = { orgUserId: 'ou_emma', contentId: 'evn_1', expiresAt: null };

  function eventRepo(over?: Partial<EntitlementsRepository>) {
    return fakeRepo({
      listGrantTargets: vi.fn().mockResolvedValue([]),
      lockGrant: vi.fn().mockResolvedValue(null),
      insert: vi.fn(async (_orgId, input) => ({
        ...SAMPLE,
        orgUserId: input.orgUserId,
        contentId: input.contentId ?? null,
        source: input.source ?? 'manual',
      })),
      ...over,
    });
  }

  function withEvent(
    over: Partial<Omit<Event, 'settings'>> & { settings?: Partial<Event['settings']> } = {},
  ) {
    return fakeContent({
      getEvent: vi.fn().mockResolvedValue({
        ...EVENT,
        ...over,
        settings: { ...EVENT.settings, ...over.settings },
      }),
    });
  }

  describe('registering', () => {
    it('grants a public event to the caller with source self and no expiry, as the actor', async () => {
      const { svc, repo, content, appended } = build(eventRepo());
      const grant = await svc.grant({ ...register, expiresAt: new Date('2099-01-01') }, james);
      expect(content.getEvent).toHaveBeenCalledWith('evn_1', SYSTEM);
      expect(repo.insert).toHaveBeenCalledWith('org-1', {
        orgUserId: 'ou_james',
        contentId: 'evn_1',
        expiresAt: null,
        source: 'self',
      });
      expect(grant.source).toBe('self');
      expect(repo.lockCapacity).not.toHaveBeenCalled();
      expect(appended).toEqual([
        expect.objectContaining({
          type: 'entitlement.created',
          metadata: { actorId: 'ou_james' },
        }),
      ]);
    });

    it('answers 404 for an event that is not published', async () => {
      for (const status of ['draft', 'canceled'] as const) {
        const { svc, append } = build(eventRepo(), withEvent({ status }));
        await expect(svc.grant(register, james)).rejects.toBeInstanceOf(NotFoundError);
        expect(append).not.toHaveBeenCalled();
      }
    });

    it('answers 404 on the event routes for an id that is no event', async () => {
      for (const type of [null, 'course'] as const) {
        const { svc } = build(
          eventRepo(),
          fakeContent({ contentTypeOf: vi.fn().mockResolvedValue(type) }),
        );
        await expect(
          svc.grant({ ...register, contentType: 'event' }, james),
        ).rejects.toBeInstanceOf(NotFoundError);
      }
    });

    it('refuses already_registered to an attendee, through a bundle too', async () => {
      const { svc, append } = build(
        eventRepo({
          listGrantTargets: vi.fn().mockResolvedValue([{ contentId: 'evn_1', bundleId: null }]),
        }),
      );
      await expect(svc.grant(register, james)).rejects.toMatchObject({
        code: 'already_registered',
      });
      const bundled = build(
        eventRepo({
          listGrantTargets: vi.fn().mockResolvedValue([{ contentId: null, bundleId: 'bnd_1' }]),
        }),
        fakeContent({
          findBundleItems: vi.fn().mockResolvedValue([
            {
              orgId: 'org-1',
              bundleId: 'bnd_1',
              contentId: 'evn_1',
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          ]),
        }),
      );
      await expect(bundled.svc.grant(register, james)).rejects.toMatchObject({
        code: 'already_registered',
      });
      expect(append).not.toHaveBeenCalled();
      expect(bundled.append).not.toHaveBeenCalled();
    });

    it('refuses already_registered before checking the event type', async () => {
      const { svc } = build(
        eventRepo({
          listGrantTargets: vi.fn().mockResolvedValue([{ contentId: 'evn_1', bundleId: null }]),
        }),
        withEvent({ settings: { type: 'private' } }),
      );
      await expect(svc.grant(register, james)).rejects.toMatchObject({
        code: 'already_registered',
      });
    });

    it('refuses 403 on a private event, to staff registering themselves too', async () => {
      const { svc, append } = build(eventRepo(), withEvent({ settings: { type: 'private' } }));
      await expect(svc.grant(register, james)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(svc.grant({ ...register, orgUserId: 'ou_sarah' }, sarah)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      expect(append).not.toHaveBeenCalled();
    });

    it('refuses started once the event has started', async () => {
      const { svc } = build(
        eventRepo(),
        withEvent({ startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 1) }),
      );
      await expect(svc.grant(register, james)).rejects.toMatchObject({ code: 'started' });
    });

    it('counts the attendees under the capacity lock and refuses full', async () => {
      const repo = eventRepo({ grantedOrgUserIds: vi.fn().mockResolvedValue(['ou_a', 'ou_b']) });
      const { svc, append } = build(repo, withEvent({ settings: { capacity: 2 } }));
      await expect(svc.grant(register, james)).rejects.toBeInstanceOf(ConflictError);
      await expect(svc.grant(register, james)).rejects.toMatchObject({ code: 'full' });
      expect(repo.lockCapacity).toHaveBeenCalledWith('org-1', 'evn_1');
      expect(repo.insert).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
    });

    it('counts the grants to the event and to the bundles holding it, read from content before the transaction', async () => {
      let inTx = false;
      const reads: boolean[] = [];
      const content = withEvent({ settings: { capacity: 2 } });
      content.findBundleItems = vi.fn(async () => {
        reads.push(inTx);
        return [
          {
            orgId: 'org-1',
            bundleId: 'bnd_1',
            contentId: 'evn_1',
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ];
      });
      const repo = eventRepo({ grantedOrgUserIds: vi.fn().mockResolvedValue(['ou_a']) });
      const svc = new EntitlementsServiceImpl({
        repo,
        content,
        fileUrls: FILE_URLS,
        permissions: fakePermissions(),
        uow: {
          run: async (fn) => {
            inTx = true;
            try {
              return await fn({ entitlements: repo, outbox: { append: async () => {} } });
            } finally {
              inTx = false;
            }
          },
        },
      });
      await svc.grant(addEmma, tom);
      expect(repo.grantedOrgUserIds).toHaveBeenCalledWith('org-1', ['evn_1', 'bnd_1']);
      expect(reads).toEqual([false]);
    });

    it('takes the last place under the lock', async () => {
      const repo = eventRepo({ grantedOrgUserIds: vi.fn().mockResolvedValue(['ou_a']) });
      const { svc } = build(repo, withEvent({ settings: { capacity: 2 } }));
      await svc.grant(register, james);
      const lock = vi.mocked(repo.lockCapacity).mock.invocationCallOrder[0]!;
      const count = vi.mocked(repo.grantedOrgUserIds).mock.invocationCallOrder[0]!;
      const insert = vi.mocked(repo.insert).mock.invocationCallOrder[0]!;
      expect(lock).toBeLessThan(count);
      expect(count).toBeLessThan(insert);
    });

    it('reactivates a revoked grant through the upsert', async () => {
      const repo = eventRepo({
        lockGrant: vi.fn().mockResolvedValue({ ...SAMPLE, status: 'revoked' }),
      });
      const { svc, appended } = build(repo);
      await svc.grant(register, james);
      expect(repo.insert).toHaveBeenCalled();
      expect(appended).toEqual([expect.objectContaining({ type: 'entitlement.created' })]);
    });
  });

  describe('for someone else', () => {
    it('adds an attendee with source manual for events:write on the event', async () => {
      const { svc, repo, appended } = build(
        eventRepo(),
        withEvent({ settings: { type: 'private' } }),
      );
      const grant = await svc.grant(addEmma, tom);
      expect(repo.insert).toHaveBeenCalledWith('org-1', {
        orgUserId: 'ou_emma',
        contentId: 'evn_1',
        expiresAt: null,
        source: 'manual',
      });
      expect(grant.orgUserId).toBe('ou_emma');
      expect(appended).toEqual([
        expect.objectContaining({ type: 'entitlement.created', metadata: { actorId: 'ou_tom' } }),
      ]);
    });

    it('lets an API key with access:write grant an event, keeping its expiry', async () => {
      const { svc, repo } = build(eventRepo());
      const expiresAt = new Date('2099-06-01T00:00:00Z');
      await svc.grant({ ...addEmma, expiresAt }, checkout);
      expect(repo.insert).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({ expiresAt, source: 'manual' }),
      );
    });

    it('refuses 403 without access:write or events:write, before reading the event', async () => {
      const other = actorWith({
        id: 'ou_other',
        orgId: 'org-1',
        content: { evn_2: ['events:write'], crs_1: ['courses:write'] },
      });
      const { svc, content, append } = build(eventRepo());
      await expect(svc.grant(addEmma, james)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(svc.grant(addEmma, other)).rejects.toBeInstanceOf(ForbiddenError);
      expect(content.getEvent).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
    });

    it('refuses not_published for a draft or canceled event', async () => {
      for (const status of ['draft', 'canceled'] as const) {
        const { svc } = build(eventRepo(), withEvent({ status }));
        await expect(svc.grant(addEmma, tom)).rejects.toMatchObject({ code: 'not_published' });
      }
    });

    it('refuses ended once the event is over, and allows a started one', async () => {
      const ended = build(
        eventRepo(),
        withEvent({ startsAt: new Date(Date.now() - 7_200_000), endsAt: new Date(Date.now() - 1) }),
      );
      await expect(ended.svc.grant(addEmma, tom)).rejects.toMatchObject({ code: 'ended' });
      const running = build(
        eventRepo(),
        withEvent({
          startsAt: new Date(Date.now() - 60_000),
          endsAt: new Date(Date.now() + 60_000),
        }),
      );
      await expect(running.svc.grant(addEmma, tom)).resolves.toMatchObject({
        orgUserId: 'ou_emma',
      });
    });

    it('refuses full counting the attendees other than the person', async () => {
      const full = build(
        eventRepo({ grantedOrgUserIds: vi.fn().mockResolvedValue(['ou_a', 'ou_b']) }),
        withEvent({ settings: { capacity: 2, type: 'private' } }),
      );
      await expect(full.svc.grant(addEmma, tom)).rejects.toMatchObject({ code: 'full' });
      const bundled = build(
        eventRepo({ grantedOrgUserIds: vi.fn().mockResolvedValue(['ou_a', 'ou_emma']) }),
        withEvent({ settings: { capacity: 2 } }),
      );
      await expect(bundled.svc.grant(addEmma, tom)).resolves.toMatchObject({
        orgUserId: 'ou_emma',
      });
      expect(bundled.repo.lockCapacity).toHaveBeenCalledWith('org-1', 'evn_1');
    });

    it('changes nothing for a person who already holds an active grant', async () => {
      const existing = { ...SAMPLE, orgUserId: 'ou_emma', contentId: 'evn_1' };
      const repo = eventRepo({ lockGrant: vi.fn().mockResolvedValue(existing) });
      const { svc, append } = build(repo, withEvent({ settings: { capacity: 1 } }));
      await expect(svc.grant(addEmma, tom)).resolves.toEqual(existing);
      expect(repo.insert).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
    });
  });

  it('keeps access:write as the rule for content that is not an event', async () => {
    const { svc, repo } = build();
    const own = { orgUserId: 'ou_tom', contentId: 'crs_1', expiresAt: null };
    await expect(svc.grant(own, tom)).rejects.toBeInstanceOf(ForbiddenError);
    expect(repo.insert).not.toHaveBeenCalled();
  });

  describe('from an automation', () => {
    it('grants with source automation and no actor, under the capacity lock', async () => {
      const { svc, repo, appended } = build(eventRepo(), withEvent({ settings: { capacity: 5 } }));
      await svc.grant(addEmma, SYSTEM);
      expect(repo.lockCapacity).toHaveBeenCalledWith('org-1', 'evn_1');
      expect(repo.insert).toHaveBeenCalledWith('org-1', {
        orgUserId: 'ou_emma',
        contentId: 'evn_1',
        expiresAt: null,
        source: 'automation',
      });
      expect(appended).toEqual([
        expect.objectContaining({ type: 'entitlement.created', metadata: {} }),
      ]);
    });

    it('fails on a draft, an ended or a full event', async () => {
      const draft = build(eventRepo(), withEvent({ status: 'draft' }));
      await expect(draft.svc.grant(addEmma, SYSTEM)).rejects.toMatchObject({
        code: 'not_published',
      });
      const ended = build(eventRepo(), withEvent({ endsAt: new Date(Date.now() - 1) }));
      await expect(ended.svc.grant(addEmma, SYSTEM)).rejects.toMatchObject({ code: 'ended' });
      const full = build(
        eventRepo({ grantedOrgUserIds: vi.fn().mockResolvedValue(['ou_a']) }),
        withEvent({ settings: { capacity: 1 } }),
      );
      await expect(full.svc.grant(addEmma, SYSTEM)).rejects.toMatchObject({ code: 'full' });
      expect(full.repo.insert).not.toHaveBeenCalled();
    });

    it('counts the places when the person holds only an expired grant to a full event', async () => {
      const expired = {
        ...SAMPLE,
        orgUserId: 'ou_emma',
        contentId: 'evn_1',
        expiresAt: new Date(Date.now() - 60_000),
      };
      const { svc, repo } = build(
        eventRepo({
          lockGrant: vi.fn().mockResolvedValue(expired),
          grantedOrgUserIds: vi.fn().mockResolvedValue(['ou_a']),
        }),
        withEvent({ settings: { capacity: 1 } }),
      );
      await expect(svc.grant(addEmma, SYSTEM)).rejects.toMatchObject({ code: 'full' });
      expect(repo.insert).not.toHaveBeenCalled();
    });

    it('grants a revoked grant again when there is a place', async () => {
      const revoked = {
        ...SAMPLE,
        orgUserId: 'ou_emma',
        contentId: 'evn_1',
        status: 'revoked' as const,
      };
      const { svc, repo } = build(
        eventRepo({ lockGrant: vi.fn().mockResolvedValue(revoked) }),
        withEvent({ settings: { capacity: 2 } }),
      );
      await svc.grant(addEmma, SYSTEM);
      expect(repo.insert).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({ orgUserId: 'ou_emma', source: 'automation' }),
      );
    });
  });

  describe('revoke', () => {
    const own = { orgUserId: 'ou_james', contentId: 'evn_1' };
    const emma = { orgUserId: 'ou_emma', contentId: 'evn_1' };

    it("revokes the caller's own grant to an event, as the actor", async () => {
      const repo = eventRepo({ lockGrant: vi.fn().mockResolvedValue({ ...SAMPLE, id: 'e9' }) });
      const { svc, appended } = build(repo);
      await svc.revoke(own, james);
      expect(repo.lockGrant).toHaveBeenCalledWith('org-1', { ...own, bundleId: null });
      expect(repo.revoke).toHaveBeenCalledWith('org-1', 'e9');
      expect(appended).toEqual([
        expect.objectContaining({ type: 'entitlement.deleted', metadata: { actorId: 'ou_james' } }),
      ]);
    });

    it("revokes someone else's grant to an event with events:write or access:write", async () => {
      for (const actor of [tom, checkout]) {
        const { svc, repo } = build(eventRepo({ lockGrant: vi.fn().mockResolvedValue(SAMPLE) }));
        await svc.revoke(emma, actor);
        expect(repo.revoke).toHaveBeenCalledWith('org-1', 'e1');
      }
    });

    it("refuses 403 to revoke someone else's grant to an event without either", async () => {
      const { svc, repo } = build(eventRepo({ lockGrant: vi.fn().mockResolvedValue(SAMPLE) }));
      await expect(svc.revoke(emma, james)).rejects.toBeInstanceOf(ForbiddenError);
      expect(repo.lockGrant).not.toHaveBeenCalled();
    });

    it('needs access:write for content that is not an event', async () => {
      const { svc, repo } = build(fakeRepo({ lockGrant: vi.fn().mockResolvedValue(SAMPLE) }));
      const course = { orgUserId: 'ou_james', contentId: 'crs_1' };
      await expect(svc.revoke(course, james)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(svc.revoke(course, tom)).rejects.toBeInstanceOf(ForbiddenError);
      await svc.revoke(course, checkout);
      expect(repo.revoke).toHaveBeenCalledWith('org-1', 'e1');
    });

    it('answers 404 without a direct active grant', async () => {
      const grants = [
        null,
        { ...SAMPLE, status: 'revoked' as const },
        { ...SAMPLE, expiresAt: new Date('2020-01-01T00:00:00Z') },
      ];
      for (const grant of grants) {
        const { svc, append } = build(eventRepo({ lockGrant: vi.fn().mockResolvedValue(grant) }));
        await expect(svc.revoke(own, james)).rejects.toBeInstanceOf(NotFoundError);
        expect(append).not.toHaveBeenCalled();
      }
    });
  });

  describe('on the event routes', () => {
    it('answers 404 when the id is not an event, before any grant or revoke', async () => {
      const repo = fakeRepo({
        lockGrant: vi.fn().mockResolvedValue(SAMPLE),
      });
      const { svc, append } = build(repo);
      const course = { orgUserId: 'ou_emma', contentId: 'crs_1', contentType: 'event' as const };
      await expect(svc.grant({ ...course, expiresAt: null }, sarah)).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(svc.revoke(course, sarah)).rejects.toBeInstanceOf(NotFoundError);
      expect(repo.insert).not.toHaveBeenCalled();
      expect(repo.lockGrant).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
    });

    it('answers 404 for an id that does not exist', async () => {
      const { svc } = build(
        fakeRepo(),
        fakeContent({ contentTypeOf: vi.fn().mockResolvedValue(null) }),
      );
      await expect(svc.grant({ ...addEmma, contentType: 'event' }, sarah)).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });

    it('grants and revokes an event when the type matches', async () => {
      const { svc, repo } = build(
        eventRepo({ lockGrant: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(SAMPLE) }),
        withEvent(),
      );
      await svc.grant({ ...addEmma, contentType: 'event' }, sarah);
      expect(repo.insert).toHaveBeenCalledWith('org-1', {
        orgUserId: 'ou_emma',
        contentId: 'evn_1',
        expiresAt: null,
        source: 'manual',
      });
      await svc.revoke({ orgUserId: 'ou_emma', contentId: 'evn_1', contentType: 'event' }, sarah);
      expect(repo.revoke).toHaveBeenCalledWith('org-1', 'e1');
    });
  });

  it('records the caller on revoke', async () => {
    const { svc, appended } = build();
    await svc.revoke({ orgUserId: 's1', contentId: 'c1' }, checkout);
    expect(appended).toEqual([
      expect.objectContaining({ type: 'entitlement.deleted', metadata: { actorId: 'ou_key' } }),
    ]);
  });
});

describe('people on grants', () => {
  const PAGE = { page: 1, pageSize: 20 };

  it("lists a course's learners from the one list read with progress:read on that course, and 404s a missing course", async () => {
    const { svc, repo } = build();
    const tutor = actorWith({ orgId: 'org-1', content: { crs_1: ['progress:read'] } });
    const query = { ...PAGE, search: 'ja', sort: '-name' as const };
    await expect(svc.listCourseLearners('crs_1', query, tutor)).resolves.toMatchObject({
      total: 0,
    });
    expect(repo.courseLearners).toHaveBeenCalledWith('org-1', 'crs_1', query);
    await expect(svc.listCourseLearners('crs_2', PAGE, tutor)).rejects.toThrow(ForbiddenError);
    const reader = actorWith({ orgId: 'org-1', content: { crs_1: ['courses:read'] } });
    await expect(svc.listCourseLearners('crs_1', PAGE, reader)).rejects.toThrow(ForbiddenError);
    expect(repo.courseLearners).toHaveBeenCalledTimes(1);
    vi.mocked(repo.courseLearners).mockResolvedValue(null);
    await expect(svc.listCourseLearners('crs_1', PAGE, tutor)).rejects.toThrow(NotFoundError);
  });

  const attendees = {
    rows: [
      {
        orgUserId: 'ou_james',
        source: 'self' as const,
        grantedAt: new Date('2026-05-01T09:00:00Z'),
        profile: profileOf('ou_james', {
          firstName: 'James',
          lastName: null,
          email: 'james@example.com',
          displayName: 'Jim',
          imageAssetOrgId: 'org-1',
          imageAssetId: 'ast_1',
        }),
      },
      {
        orgUserId: 'ou_lucy',
        source: 'bundle' as const,
        grantedAt: new Date('2026-05-02T09:00:00Z'),
        profile: profileOf('ou_lucy', {
          status: 'invited',
          firstName: null,
          lastName: null,
          email: 'lucy@invite.test',
        }),
      },
    ],
    total: 2,
    ...PAGE,
  };

  it("lists an event's attendees with events:read on it, each person with their email, source and date", async () => {
    const { svc, repo } = build(fakeRepo({ eventAttendees: vi.fn().mockResolvedValue(attendees) }));
    const tom = actorWith({ orgId: 'org-1', content: { evn_1: ['events:read'] } });
    const page = await svc.listEventAttendees(
      'evn_1',
      { ...PAGE, search: 'jam', sort: '-name' },
      tom,
    );
    expect(repo.eventAttendees).toHaveBeenCalledWith('org-1', 'evn_1', {
      ...PAGE,
      search: 'jam',
      searchBy: 'admin',
      sort: { field: 'name', direction: 'desc' },
    });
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
    await expect(svc.listEventAttendees('evn_2', PAGE, tom)).rejects.toThrow(ForbiddenError);
    vi.mocked(repo.eventAttendees).mockResolvedValue(null);
    await expect(svc.listEventAttendees('evn_1', PAGE, tom)).rejects.toThrow(NotFoundError);
  });

  it('lists the attendees of an event to its host by the name shown, without emails', async () => {
    const { svc, repo } = build(fakeRepo({ eventAttendees: vi.fn().mockResolvedValue(attendees) }));
    const host = actorWith({ orgId: 'org-1', content: { evn_1: ['events:read'] } });
    const page = await svc.listMemberEventAttendees(
      'evn_1',
      { ...PAGE, search: 'jim', sort: 'name' },
      host,
    );
    expect(repo.eventAttendees).toHaveBeenCalledWith('org-1', 'evn_1', {
      ...PAGE,
      search: 'jim',
      searchBy: 'shownName',
      sort: { field: 'shownName', direction: 'asc' },
    });
    expect(page.rows).toEqual([
      {
        orgUserId: 'ou_james',
        name: 'Jim',
        avatarUrl: 'https://cdn.test/org-1/ou_james/ast_1',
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
    await svc.listMemberEventAttendees('evn_1', PAGE, host);
    expect(repo.eventAttendees).toHaveBeenLastCalledWith(
      'org-1',
      'evn_1',
      expect.objectContaining({ sort: { field: 'grantedAt', direction: 'asc' } }),
    );
    await expect(
      svc.listMemberEventAttendees('evn_1', PAGE, actorWith({ orgId: 'org-1' })),
    ).rejects.toThrow(ForbiddenError);
  });
});
