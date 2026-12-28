import { describe, expect, it, vi } from 'vitest';
import { actorWith } from '../../organizations/index.js';
import {
  communityMailReads as communityMail,
  mailerLookups,
  type CommunityMailDeps,
  type MailerLookupsDeps,
} from './reads.js';

const SYSTEM = actorWith({ id: 'system', orgId: 'org_1', owner: true });
const SARAH = actorWith({
  id: 'ou_sarah',
  orgId: 'org_1',
  org: ['communities:read'],
  content: { crs_1: ['courses:write'] },
});

const reject = async (): Promise<never> => {
  throw new Error('not expected');
};

function deps(over: Partial<CommunityMailDeps> = {}): CommunityMailDeps {
  return {
    content: {
      lookupSpace: reject,
      lookupSpaces: reject,
      listContentTitles: reject,
      findBundleItems: reject,
    },
    entitlements: {
      communitiesOpenedBy: reject,
      communityMembersAmong: reject,
      spaceOpenersAmong: reject,
      spaceOpeners: reject,
      countActiveSpaceMembers: reject,
      communityIdsOpenedFor: reject,
      grant: reject,
    },
    organizations: {
      getById: reject,
      actorFor: reject,
      systemActor: () => SYSTEM,
      holders: reject,
      findRole: reject,
      displayNames: reject,
    },
    posts: { find: reject },
    subscriptions: { followerIds: reject, itemSubscriptions: reject },
    discussion: { getComment: reject },
    chats: { chatSummary: reject, latestMessageBody: reject, isBlocked: reject },
    bodies: { parse: (body: string) => ({ text: body, mentions: [], assetIds: [] }) },
    ...over,
  };
}

function organizations(
  over: Partial<CommunityMailDeps['organizations']>,
): CommunityMailDeps['organizations'] {
  return { ...deps().organizations, ...over };
}

function content(over: Partial<CommunityMailDeps['content']>): CommunityMailDeps['content'] {
  return { ...deps().content, ...over };
}

function entitlements(
  over: Partial<CommunityMailDeps['entitlements']>,
): CommunityMailDeps['entitlements'] {
  return { ...deps().entitlements, ...over };
}

describe('communityMail', () => {
  it('names the spaces of the community that entitlements opens to the person, in order', async () => {
    const lookupSpaces = vi.fn(
      async () =>
        [
          { id: 'spc_1', name: 'SaaS founders' },
          { id: 'spc_2', name: 'Clinic' },
          { id: 'spc_3', name: 'Lounge' },
        ] as never,
    );
    const spaceOpenersAmong = vi.fn(async (_orgId: string, spaceId: string, ids: string[]) =>
      spaceId === 'spc_2' ? [] : ids,
    );
    const { mail } = communityMail(
      deps({
        content: content({ lookupSpaces }),
        entitlements: entitlements({ spaceOpenersAmong }),
      }),
    );

    await expect(mail.openSpaceNames('org_1', 'ou_sarah', 'cmy_1')).resolves.toEqual([
      'SaaS founders',
      'Lounge',
    ]);
    expect(lookupSpaces).toHaveBeenCalledWith('org_1', 'cmy_1');
    expect(spaceOpenersAmong).toHaveBeenCalledWith('org_1', 'spc_1', ['ou_sarah']);
  });

  it('names the open spaces of a person who has not accepted their invitation yet', async () => {
    const actorFor = vi.fn(async () => null);
    const { mail } = communityMail(
      deps({
        organizations: organizations({ actorFor }),
        content: content({
          lookupSpaces: async () => [{ id: 'spc_1', name: 'SaaS founders' }] as never,
        }),
        entitlements: entitlements({ spaceOpenersAmong: async (_o, _s, ids) => ids }),
      }),
    );

    await expect(mail.openSpaceNames('org_1', 'ou_invited', 'cmy_1')).resolves.toEqual([
      'SaaS founders',
    ]);
    expect(actorFor).not.toHaveBeenCalled();
  });

  it('names no space to a person who opens none', async () => {
    const { mail } = communityMail(
      deps({
        content: content({
          lookupSpaces: async () => [{ id: 'spc_1', name: 'SaaS founders' }] as never,
        }),
        entitlements: entitlements({ spaceOpenersAmong: async () => [] }),
      }),
    );

    await expect(mail.openSpaceNames('org_1', 'ou_gone', 'cmy_1')).resolves.toEqual([]);
  });

  it('names an org user from one names read, and as a member when it has no name', async () => {
    const displayNames = vi.fn(
      async (_orgId: string, ids: string[]): Promise<Record<string, string>> =>
        ids.includes('ou_sarah') ? { ou_sarah: 'Sarah' } : {},
    );
    const { mail } = communityMail(deps({ organizations: organizations({ displayNames }) }));

    await expect(mail.displayName('org_1', 'ou_sarah')).resolves.toBe('Sarah');
    await expect(mail.displayName('org_1', 'ou_gone')).resolves.toBe('A member');
    expect(displayNames).toHaveBeenCalledWith('org_1', ['ou_gone']);
  });

  it('reads the communities a member opens from entitlements', async () => {
    const communityIdsOpenedFor = vi.fn(async () => ['cmy_1']);
    const { mail } = communityMail(deps({ entitlements: entitlements({ communityIdsOpenedFor }) }));

    await expect(mail.memberCommunityIds('org_1', 'ou_sarah')).resolves.toEqual(['cmy_1']);
    expect(communityIdsOpenedFor).toHaveBeenCalledWith('org_1', 'ou_sarah');
  });

  it('reads which of the permissions a person holds on the org from their actor', async () => {
    const actorFor = vi.fn(async (_orgId: string, id: string) =>
      id === 'ou_sarah' ? SARAH : null,
    );
    const { mail } = communityMail(deps({ organizations: organizations({ actorFor }) }));

    await expect(
      mail.heldOnOrg('org_1', 'ou_sarah', ['communities:read', 'courses:write']),
    ).resolves.toEqual(['communities:read']);
    await expect(mail.heldOnOrg('org_1', 'ou_gone', ['communities:read'])).resolves.toEqual([]);
  });

  it("reads a post body's text through the body parser", () => {
    const parse = vi.fn(() => ({ text: 'Plain words', mentions: [], assetIds: [] }));
    const { mail } = communityMail(deps({ bodies: { parse } }));
    expect(mail.postText('**Plain** words')).toBe('Plain words');
    expect(parse).toHaveBeenCalledWith('**Plain** words');
  });

  it('reads followers from the post subscriptions', async () => {
    const followerIds = vi.fn(async () => ['ou_emma']);
    const { mail } = communityMail(
      deps({ subscriptions: { followerIds, itemSubscriptions: reject } }),
    );

    await expect(mail.followerIds('org_1', 'pst_1')).resolves.toEqual(['ou_emma']);
    expect(followerIds).toHaveBeenCalledWith('org_1', 'pst_1');
  });

  it("reads each chat participant's mute from the chat's subscriptions", async () => {
    const at = new Date('2026-01-01T00:00:00Z');
    const until = new Date('2030-01-01T00:00:00Z');
    const participant = (orgUserId: string) => ({ orgUserId, leftAt: null }) as never;
    const itemSubscriptions = vi.fn(async () => [
      {
        orgId: 'org_1',
        orgUserId: 'ou_james',
        itemType: 'chat' as const,
        itemId: 'cht_1',
        state: 'muted' as const,
        mutedUntil: until,
        createdAt: at,
      },
      {
        orgId: 'org_1',
        orgUserId: 'ou_emma',
        itemType: 'chat' as const,
        itemId: 'cht_1',
        state: 'muted' as const,
        mutedUntil: null,
        createdAt: at,
      },
    ]);
    const { mail } = communityMail(
      deps({
        subscriptions: { followerIds: reject, itemSubscriptions },
        chats: {
          chatSummary: async () => ({
            chat: {
              communityId: 'cmy_1',
              kind: 'group',
              status: 'open',
              createdBy: 'ou_sarah',
            } as never,
            participants: [
              participant('ou_sarah'),
              participant('ou_james'),
              participant('ou_emma'),
            ],
          }),
          latestMessageBody: reject,
          isBlocked: reject,
        },
      }),
    );

    const chat = await mail.chat('org_1', 'cht_1');
    expect(chat?.participants).toEqual([
      { orgUserId: 'ou_sarah', muted: false, mutedUntil: null, leftAt: null },
      { orgUserId: 'ou_james', muted: true, mutedUntil: until, leftAt: null },
      { orgUserId: 'ou_emma', muted: true, mutedUntil: null, leftAt: null },
    ]);
    expect(itemSubscriptions).toHaveBeenCalledWith('org_1', { type: 'chat', id: 'cht_1' });
  });

  it('grants through the one grant, as the system actor', async () => {
    const grant = vi.fn(async () => ({}) as never);
    const { grants } = communityMail(deps({ entitlements: entitlements({ grant }) }));
    const input = { orgUserId: 'ou_sarah', contentId: 'cmy_1', expiresAt: null };

    await grants.grant('org_1', input);

    expect(grant).toHaveBeenCalledWith(input, SYSTEM);
  });

  it('reads the community title and the stored space', async () => {
    const listContentTitles = vi.fn(async () => [
      { id: 'cmy_1', title: 'Spring cohort', type: 'community' as const },
    ]);
    const lookupSpace = vi.fn(
      async () => ({ name: 'Practice', communityId: 'cmy_1', capacity: null }) as never,
    );
    const { mail } = communityMail(deps({ content: content({ listContentTitles, lookupSpace }) }));

    await expect(mail.communityTitle('org_1', 'cmy_1')).resolves.toBe('Spring cohort');
    await expect(mail.space('org_1', 'spc_1')).resolves.toEqual({
      name: 'Practice',
      communityId: 'cmy_1',
      capacity: null,
    });
    expect(listContentTitles).toHaveBeenCalledWith('org_1', {
      ids: ['cmy_1'],
      type: ['community'],
    });
    expect(lookupSpace).toHaveBeenCalledWith('org_1', 'spc_1');
  });

  it('names the content item or bundle', async () => {
    const { mail } = communityMail(
      deps({
        content: content({
          listContentTitles: async (_orgId, query) =>
            query.ids?.includes('bnd_1')
              ? [{ id: 'bnd_1', title: 'All access', type: 'bundle' as const }]
              : [{ id: 'cmy_1', title: 'Spring cohort', type: 'community' as const }],
        }),
      }),
    );

    await expect(mail.contentInfo('org_1', { bundleId: 'bnd_1' })).resolves.toEqual({
      title: 'All access',
      type: 'bundle',
    });
    await expect(mail.contentInfo('org_1', { contentId: 'cmy_1' })).resolves.toEqual({
      title: 'Spring cohort',
      type: 'community',
    });
  });

  it('reads a role of the organization and answers null for a role the org lacks', async () => {
    const findRole = vi.fn(async (_orgId: string, key: string) =>
      key === 'gone' ? null : ({ name: 'Tutor', permissions: ['courses:write'] } as never),
    );
    const { mail } = communityMail(deps({ organizations: organizations({ findRole }) }));

    await expect(mail.role('org_1', 'instructor')).resolves.toEqual({
      name: 'Tutor',
      permissions: ['courses:write'],
    });
    await expect(mail.role('org_1', 'gone')).resolves.toBeNull();
    expect(findRole).toHaveBeenCalledWith('org_1', 'instructor');
  });

  it('asks organizations for the holders of a permission', async () => {
    const holders = vi.fn(async () => ['ou_emma']);
    const { mail } = communityMail(deps({ organizations: organizations({ holders }) }));

    await expect(mail.holders('org_1', 'communities:moderate', 'cmy_1')).resolves.toEqual([
      'ou_emma',
    ]);
    expect(holders).toHaveBeenCalledWith('org_1', 'communities:moderate', 'cmy_1');
  });
});

describe('mailerLookups', () => {
  function lookupDeps(over: Partial<MailerLookupsDeps> = {}): MailerLookupsDeps {
    return {
      content: { listContentTitles: reject },
      organizations: { getOrgUsersByIds: reject, personIn: reject },
      ...over,
    };
  }

  it('finds the address an org user has in the org', async () => {
    const lookups = mailerLookups(
      lookupDeps({
        organizations: {
          getOrgUsersByIds: async (_orgId, ids) =>
            ids.includes('ou_sarah')
              ? [{ id: 'ou_sarah', userId: 'usr_sarah', status: 'active' } as never]
              : [],
          personIn: async (orgId, userId) =>
            orgId === 'org_1' && userId === 'usr_sarah'
              ? { email: 'sarah@example.com', firstName: 'Sarah', lastName: 'Lee' }
              : null,
        },
      }),
    );

    await expect(lookups.orgUserPerson('org_1', 'ou_sarah')).resolves.toEqual({
      userId: 'usr_sarah',
      email: 'sarah@example.com',
    });
    await expect(lookups.orgUserPerson('org_1', 'ou_gone')).resolves.toBeNull();
  });

  it('names a content item from the one content title lookup, and no bundle', async () => {
    const listContentTitles = vi.fn(async () => [
      { id: 'crs_1', title: 'Spanish basics', type: 'course' as const },
    ]);
    const lookups = mailerLookups(lookupDeps({ content: { listContentTitles } }));

    await expect(lookups.contentInfo('org_1', 'crs_1')).resolves.toEqual({
      id: 'crs_1',
      title: 'Spanish basics',
      type: 'course',
    });
    expect(listContentTitles).toHaveBeenCalledWith('org_1', {
      ids: ['crs_1'],
      type: ['course', 'download', 'community', 'event'],
    });
  });
});
