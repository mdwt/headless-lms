import { describe, expect, it } from 'vitest';
import { actorWith } from '../organizations/index.js';
import { ForbiddenError } from '../shared/errors.js';
import type { Actor } from '../shared/actor.js';
import { entitlementsQueryAccess } from './queries.js';

const page = { page: 1, pageSize: 20 };
const who = { id: 'ou_emma', orgId: 'org_acme' };
const base = { orgId: 'org_acme', viewerId: 'ou_emma' };
const nowhere = { org: false, content: [] };
const communities = (moderates: { org: boolean; content: string[] } = nowhere) => ({
  communities: { reads: nowhere, moderates },
});

const entries: [string, (actor: Actor) => unknown][] = [
  ['listEntitlements', (actor) => entitlementsQueryAccess.listEntitlements(actor, page)],
  [
    'listEventAttendees',
    (actor) => entitlementsQueryAccess.listEventAttendees(actor, 'evn_1', page),
  ],
  [
    'listCourseLearners',
    (actor) => entitlementsQueryAccess.listCourseLearners(actor, 'crs_1', page),
  ],
  [
    'listEnrollmentSeries',
    (actor) => entitlementsQueryAccess.listEnrollmentSeries(actor, { days: 30 }),
  ],
  ['getEventAnalytics', (actor) => entitlementsQueryAccess.getEventAnalytics(actor, 'evn_1')],
];

const communityEntries: [string, (actor: Actor) => unknown][] = [
  [
    'listCommunityMembers',
    (actor) => entitlementsQueryAccess.listCommunityMembers(actor, 'cmy_1', page),
  ],
  [
    'getCommunityMember',
    (actor) => entitlementsQueryAccess.getCommunityMember(actor, 'cmy_1', 'ou_james'),
  ],
  ['listSpaceMembers', (actor) => entitlementsQueryAccess.listSpaceMembers(actor, 'spc_1', page)],
  ['getSpaceMember', (actor) => entitlementsQueryAccess.getSpaceMember(actor, 'spc_1', 'ou_james')],
];

const contactEntries: [string, (actor: Actor) => unknown][] = [
  [
    'listCommunityMemberContacts',
    (actor) => entitlementsQueryAccess.listCommunityMemberContacts(actor, 'cmy_1', page),
  ],
  [
    'listSpaceMemberContacts',
    (actor) => entitlementsQueryAccess.listSpaceMemberContacts(actor, 'spc_1', page),
  ],
];

describe('entitlementsQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(entitlementsQueryAccess).sort()).toEqual(
      [...entries, ...communityEntries, ...contactEntries, ['getEntitlement']].map(([name]) => name).sort(),
    );
  });

  describe.each(communityEntries)('%s', (_name, scopeOf) => {
    it('refuses nobody and leaves membership to the statement', () => {
      expect(scopeOf(actorWith(who))).toEqual({
        ...base,
        communities: { reads: { org: false, content: [] }, moderates: { org: false, content: [] } },
      });
    });

    it('passes where the caller reads and moderates communities', () => {
      const moderator = actorWith({
        ...who,
        org: ['people:read'],
        content: { cmy_1: ['communities:moderate'], cmy_2: ['communities:read'] },
      });
      const reader = actorWith({ ...who, org: ['communities:read'] });

      expect(scopeOf(moderator)).toEqual({
        ...base,
        communities: {
          reads: { org: false, content: ['cmy_2'] },
          moderates: { org: false, content: ['cmy_1'] },
        },
      });
      expect(scopeOf(reader)).toEqual({
        ...base,
        communities: { reads: { org: true, content: [] }, moderates: { org: false, content: [] } },
      });
    });
  });

  describe.each(contactEntries)('%s', (_name, scopeOf) => {
    it('refuses a caller who only reads the community', () => {
      for (const org of [[], ['communities:read'], ['communities:read', 'people:read']] as const) {
        expect(() => scopeOf(actorWith({ ...who, org: [...org] }))).toThrow(ForbiddenError);
      }
    });

    it('passes where a moderator reads and moderates', () => {
      expect(
        scopeOf(actorWith({ ...who, content: { cmy_1: ['communities:moderate'] } })),
      ).toEqual({
        ...base,
        communities: {
          reads: { org: false, content: [] },
          moderates: { org: false, content: ['cmy_1'] },
        },
      });
    });
  });

  it('listCommunityMemberContacts refuses a moderator of another community', () => {
    const elsewhere = actorWith({ ...who, content: { cmy_2: ['communities:moderate'] } });
    expect(() =>
      entitlementsQueryAccess.listCommunityMemberContacts(elsewhere, 'cmy_1', page),
    ).toThrow(ForbiddenError);
  });

  it.each(entries)('%s refuses a caller who holds nothing', (_name, scopeOf) => {
    expect(() => scopeOf(actorWith())).toThrow(ForbiddenError);
  });

  describe('getEntitlement', () => {
    it('refuses nobody and passes what lets the caller see a grant', () => {
      const staff = actorWith({ ...who, org: ['access:read', 'people:read'] });
      const host = actorWith({
        ...who,
        content: {
          evn_1: ['events:read'],
          crs_1: ['progress:read'],
          cmy_1: ['communities:moderate'],
        },
      });

      expect(entitlementsQueryAccess.getEntitlement(actorWith(who), 'ent_1')).toEqual({
        ...base,
        ...communities(),
        everyGrant: false,
        items: {
          course: { org: false, content: [] },
          event: { org: false, content: [] },
        },
      });
      expect(entitlementsQueryAccess.getEntitlement(staff, 'ent_1')).toMatchObject({
        everyGrant: true,
      });
      expect(
        entitlementsQueryAccess.getEntitlement(actorWith({ ...who, org: ['access:read'] }), 'ent_1'),
      ).toMatchObject({ everyGrant: false });
      expect(entitlementsQueryAccess.getEntitlement(host, 'ent_1')).toMatchObject({
        ...communities({ org: false, content: ['cmy_1'] }),
        items: {
          course: { org: false, content: ['crs_1'] },
          event: { org: false, content: ['evn_1'] },
        },
      });
    });
  });

  describe('listEntitlements', () => {
    it('opens every grant with access:read and people:read together', () => {
      const staff = actorWith({ ...who, org: ['access:read', 'people:read'] });

      expect(entitlementsQueryAccess.listEntitlements(staff, page)).toEqual({
        ...base,
        ...communities(),
        item: null,
      });
      expect(entitlementsQueryAccess.listEntitlements(staff, { ...page, contentId: 'crs_1' })).toEqual({
        ...base,
        ...communities(),
        item: null,
      });
      expect(() =>
        entitlementsQueryAccess.listEntitlements(actorWith({ ...who, org: ['access:read'] }), page),
      ).toThrow('You need access:read and people:read');
    });

    it("opens the grants to one item with that item's people permission", () => {
      const holder = actorWith({
        ...who,
        content: {
          crs_1: ['progress:read'],
          evn_1: ['events:read'],
          cmy_1: ['communities:moderate'],
        },
      });

      const moderates = communities({ org: false, content: ['cmy_1'] });

      expect(entitlementsQueryAccess.listEntitlements(holder, { ...page, contentId: 'crs_1' })).toEqual({
        ...base,
        ...moderates,
        item: { id: 'crs_1', types: ['course'] },
      });
      expect(entitlementsQueryAccess.listEntitlements(holder, { ...page, contentId: 'evn_1' })).toEqual({
        ...base,
        ...moderates,
        item: { id: 'evn_1', types: ['event'] },
      });
      expect(entitlementsQueryAccess.listEntitlements(holder, { ...page, contentId: 'cmy_1' })).toEqual({
        ...base,
        ...moderates,
        item: { id: 'cmy_1', types: ['community'] },
      });
      expect(() =>
        entitlementsQueryAccess.listEntitlements(holder, { ...page, contentId: 'crs_2' }),
      ).toThrow(ForbiddenError);
      expect(() => entitlementsQueryAccess.listEntitlements(holder, page)).toThrow(ForbiddenError);
    });

    it('does not open grants to a download through its read permission', () => {
      const reader = actorWith({ ...who, content: { dwn_1: ['downloads:read'] } });
      expect(() =>
        entitlementsQueryAccess.listEntitlements(reader, { ...page, contentId: 'dwn_1' }),
      ).toThrow(ForbiddenError);
    });
  });

  it('listEventAttendees needs events:read on the event or the org', () => {
    const host = actorWith({ ...who, content: { evn_1: ['events:read'] } });
    const staff = actorWith({ ...who, org: ['events:read'] });

    expect(entitlementsQueryAccess.listEventAttendees(host, 'evn_1', page)).toEqual(base);
    expect(entitlementsQueryAccess.listEventAttendees(staff, 'evn_2', page)).toEqual(base);
    expect(() => entitlementsQueryAccess.listEventAttendees(host, 'evn_2', page)).toThrow(
      ForbiddenError,
    );
    expect(() =>
      entitlementsQueryAccess.listEventAttendees(
        actorWith({ org: ['access:read'] }),
        'evn_1',
        page,
      ),
    ).toThrow(ForbiddenError);
  });

  it('listCourseLearners needs progress:read on the course or the org', () => {
    const instructor = actorWith({ ...who, content: { crs_1: ['progress:read'] } });
    const staff = actorWith({ ...who, org: ['people:read'] });

    expect(entitlementsQueryAccess.listCourseLearners(instructor, 'crs_1', page)).toEqual(base);
    expect(entitlementsQueryAccess.listCourseLearners(staff, 'crs_2', page)).toEqual(base);
    expect(() => entitlementsQueryAccess.listCourseLearners(instructor, 'crs_2', page)).toThrow(
      ForbiddenError,
    );
    expect(() =>
      entitlementsQueryAccess.listCourseLearners(
        actorWith({ org: ['access:read'] }),
        'crs_1',
        page,
      ),
    ).toThrow(ForbiddenError);
  });

  it("listEnrollmentSeries needs analytics:read for the organization and the item's people permission for one item", () => {
    const analyst = actorWith({ ...who, org: ['analytics:read'] });
    const holder = actorWith({
      ...who,
      content: { crs_1: ['progress:read'], evn_1: ['events:read'] },
    });

    expect(entitlementsQueryAccess.listEnrollmentSeries(analyst, { days: 30 })).toEqual({
      ...base,
      ...communities(),
      item: null,
    });
    expect(
      entitlementsQueryAccess.listEnrollmentSeries(holder, { days: 7, contentId: 'crs_1' }),
    ).toEqual({ ...base, ...communities(), item: { id: 'crs_1', types: ['course'] } });
    expect(
      entitlementsQueryAccess.listEnrollmentSeries(holder, { days: 7, contentId: 'evn_1' }),
    ).toEqual({ ...base, ...communities(), item: { id: 'evn_1', types: ['event'] } });
    expect(() => entitlementsQueryAccess.listEnrollmentSeries(holder, { days: 30 })).toThrow(
      ForbiddenError,
    );
    expect(() =>
      entitlementsQueryAccess.listEnrollmentSeries(analyst, { days: 30, contentId: 'crs_1' }),
    ).toThrow(ForbiddenError);
    expect(() =>
      entitlementsQueryAccess.listEnrollmentSeries(holder, { days: 30, contentId: 'crs_2' }),
    ).toThrow(ForbiddenError);
  });

  it('getEventAnalytics needs events:read on the event or the org', () => {
    const host = actorWith({ ...who, content: { evn_1: ['events:read'] } });
    const staff = actorWith({ ...who, org: ['events:read'] });

    expect(entitlementsQueryAccess.getEventAnalytics(host, 'evn_1')).toEqual(base);
    expect(entitlementsQueryAccess.getEventAnalytics(staff, 'evn_2')).toEqual(base);
    expect(() => entitlementsQueryAccess.getEventAnalytics(host, 'evn_2')).toThrow(ForbiddenError);
    expect(() =>
      entitlementsQueryAccess.getEventAnalytics(actorWith({ org: ['analytics:read'] }), 'evn_1'),
    ).toThrow(ForbiddenError);
  });
});
