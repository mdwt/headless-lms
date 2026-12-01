import { describe, expect, it } from 'vitest';
import { actorWith } from '../organizations/index.js';
import { ForbiddenError } from '../shared/errors.js';
import type { Actor } from '../shared/actor.js';
import { entitlementsQueryAccess } from './queries.js';

const page = { page: 1, pageSize: 20 };
const who = { id: 'ou_emma', orgId: 'org_acme' };
const base = { orgId: 'org_acme', viewerId: 'ou_emma' };

const entries: [string, (actor: Actor) => unknown][] = [
  ['listGrants', (actor) => entitlementsQueryAccess.listGrants(actor, page)],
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
  ['listSpaceMembers', (actor) => entitlementsQueryAccess.listSpaceMembers(actor, 'spc_1', page)],
  ['getSpaceMember', (actor) => entitlementsQueryAccess.getSpaceMember(actor, 'spc_1', 'ou_james')],
];

describe('entitlementsQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(entitlementsQueryAccess).sort()).toEqual(
      [...entries, ...communityEntries, ['getGrant']].map(([name]) => name).sort(),
    );
  });

  describe.each(communityEntries)('%s', (_name, scopeOf) => {
    it('refuses nobody and leaves membership to the statement', () => {
      expect(scopeOf(actorWith(who))).toEqual({
        ...base,
        reads: { org: false, content: [] },
        moderates: { org: false, content: [] },
        people: false,
      });
    });

    it('passes where the caller reads and moderates communities, and whether they may see people', () => {
      const moderator = actorWith({
        ...who,
        org: ['people:read'],
        content: { cmy_1: ['communities:moderate'], cmy_2: ['communities:read'] },
      });
      const reader = actorWith({ ...who, org: ['communities:read'] });

      expect(scopeOf(moderator)).toEqual({
        ...base,
        reads: { org: false, content: ['cmy_2'] },
        moderates: { org: false, content: ['cmy_1'] },
        people: true,
      });
      expect(scopeOf(reader)).toEqual({
        ...base,
        reads: { org: true, content: [] },
        moderates: { org: false, content: [] },
        people: false,
      });
    });
  });

  it.each(entries)('%s refuses a caller who holds nothing', (_name, scopeOf) => {
    expect(() => scopeOf(actorWith())).toThrow(ForbiddenError);
  });

  describe('getGrant', () => {
    it('refuses nobody and passes what lets the caller see a grant and its holder', () => {
      const staff = actorWith({ ...who, org: ['access:read', 'people:read'] });
      const host = actorWith({
        ...who,
        content: { evn_1: ['events:write'], crs_1: ['progress:read'] },
      });

      expect(entitlementsQueryAccess.getGrant(actorWith(who), 'ent_1')).toEqual({
        ...base,
        everyGrant: false,
        people: false,
        events: { org: false, content: [] },
        courses: { org: false, content: [] },
      });
      expect(entitlementsQueryAccess.getGrant(staff, 'ent_1')).toMatchObject({
        everyGrant: true,
        people: true,
      });
      expect(entitlementsQueryAccess.getGrant(host, 'ent_1')).toMatchObject({
        events: { org: false, content: ['evn_1'] },
        courses: { org: false, content: ['crs_1'] },
      });
    });
  });

  describe('listGrants', () => {
    it('opens every grant with access:read, with people only for people:read', () => {
      const reader = actorWith({ ...who, org: ['access:read'] });
      const staff = actorWith({ ...who, org: ['access:read', 'people:read'] });

      expect(entitlementsQueryAccess.listGrants(reader, page)).toEqual({
        ...base,
        everyGrant: true,
        people: false,
        course: null,
      });
      expect(entitlementsQueryAccess.listGrants(staff, page)).toEqual({
        ...base,
        everyGrant: true,
        people: true,
        course: null,
      });
    });

    it('opens the grants to one item to a caller who holds progress:read on it', () => {
      const instructor = actorWith({ ...who, content: { crs_1: ['progress:read'] } });

      expect(
        entitlementsQueryAccess.listGrants(instructor, { ...page, contentId: 'crs_1' }),
      ).toEqual({ ...base, everyGrant: false, people: false, course: 'crs_1' });
      expect(() =>
        entitlementsQueryAccess.listGrants(instructor, { ...page, contentId: 'crs_2' }),
      ).toThrow('You need access:read, or progress:read on this course, to see who holds it');
      expect(() => entitlementsQueryAccess.listGrants(instructor, page)).toThrow(
        'You need access:read',
      );
    });

    it('names the item for a reader of every grant who holds progress:read on it', () => {
      const reader = actorWith({
        ...who,
        org: ['access:read'],
        content: { crs_1: ['progress:read'] },
      });

      expect(entitlementsQueryAccess.listGrants(reader, { ...page, contentId: 'crs_1' })).toEqual({
        ...base,
        everyGrant: true,
        people: false,
        course: 'crs_1',
      });
      expect(
        entitlementsQueryAccess.listGrants(reader, { ...page, contentId: 'crs_2' }),
      ).toMatchObject({ everyGrant: true, course: null });
    });

    it('does not open grants through people:read alone', () => {
      expect(() =>
        entitlementsQueryAccess.listGrants(actorWith({ org: ['people:read'] }), page),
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

  it('listEnrollmentSeries needs analytics:read for the organization and the people permission of one item', () => {
    const analyst = actorWith({ ...who, org: ['analytics:read'] });
    const instructor = actorWith({ ...who, content: { crs_1: ['progress:read'] } });
    const host = actorWith({ ...who, content: { evn_1: ['events:read'] } });
    const moderator = actorWith({ ...who, content: { cmy_1: ['communities:moderate'] } });
    const staff = actorWith({ ...who, org: ['events:read', 'progress:read'] });

    expect(entitlementsQueryAccess.listEnrollmentSeries(analyst, { days: 30 })).toEqual({
      ...base,
      types: 'all',
    });
    expect(
      entitlementsQueryAccess.listEnrollmentSeries(instructor, { days: 7, contentId: 'crs_1' }),
    ).toEqual({ ...base, types: ['course'] });
    expect(
      entitlementsQueryAccess.listEnrollmentSeries(host, { days: 7, contentId: 'evn_1' }),
    ).toEqual({ ...base, types: ['event'] });
    expect(
      entitlementsQueryAccess.listEnrollmentSeries(moderator, { days: 7, contentId: 'cmy_1' }),
    ).toEqual({ ...base, types: ['community'] });
    expect(
      entitlementsQueryAccess.listEnrollmentSeries(staff, { days: 7, contentId: 'dwn_1' }),
    ).toEqual({ ...base, types: ['course', 'event'] });
    expect(() =>
      entitlementsQueryAccess.listEnrollmentSeries(
        actorWith({ ...who, content: { cmy_1: ['communities:read'] } }),
        { days: 7, contentId: 'cmy_1' },
      ),
    ).toThrow(ForbiddenError);
    expect(() => entitlementsQueryAccess.listEnrollmentSeries(instructor, { days: 30 })).toThrow(
      ForbiddenError,
    );
    expect(() =>
      entitlementsQueryAccess.listEnrollmentSeries(analyst, { days: 30, contentId: 'crs_1' }),
    ).toThrow(ForbiddenError);
    expect(() =>
      entitlementsQueryAccess.listEnrollmentSeries(instructor, { days: 30, contentId: 'crs_2' }),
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
