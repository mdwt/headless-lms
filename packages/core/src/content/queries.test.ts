import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '../shared/errors.js';
import type { Actor } from '../shared/actor.js';
import { actorWith } from '../organizations/index.js';
import { contentQueryAccess } from './queries.js';

const PAGE = { page: 1, pageSize: 20 };

const courseReads: [string, (actor: Actor) => unknown][] = [
  ['listCourses', (actor) => contentQueryAccess.listCourses(actor, PAGE)],
  ['getCourse', (actor) => contentQueryAccess.getCourse(actor, 'crs_1')],
  ['listModules', (actor) => contentQueryAccess.listModules(actor, 'crs_1')],
  ['listActivities', (actor) => contentQueryAccess.listActivities(actor, 'crs_1')],
  ['getActivity', (actor) => contentQueryAccess.getActivity(actor, 'crs_1', 'act_1')],
];
const downloadReads: [string, (actor: Actor) => unknown][] = [
  ['listDownloads', (actor) => contentQueryAccess.listDownloads(actor, PAGE)],
  ['getDownload', (actor) => contentQueryAccess.getDownload(actor, 'dwn_1')],
];
const bundleReads: [string, (actor: Actor) => unknown][] = [
  ['listBundles', (actor) => contentQueryAccess.listBundles(actor, PAGE)],
  ['getBundle', (actor) => contentQueryAccess.getBundle(actor, 'bun_1')],
];

const SCOPE = { orgId: 'org_acme', viewerId: 'ou_emma' };
const member = actorWith({ id: 'ou_emma', orgId: 'org_acme' });

describe('contentQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(contentQueryAccess).sort()).toEqual(
      [
        'listContent',
        'listEvents',
        'getEvent',
        'getEventCalendarEntry',
        'listCommunities',
        'getCommunity',
        'listSpaces',
        'getSpace',
        'getCommunityNotificationCategories',
        ...[...courseReads, ...downloadReads, ...bundleReads].map(([name]) => name),
      ].sort(),
    );
  });

  it.each(courseReads)('%s puts what courses:read covers in the scope', (_name, scopeOf) => {
    const admin = actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['courses:read'] });
    const tutor = actorWith({
      id: 'ou_emma',
      orgId: 'org_acme',
      content: { crs_1: ['courses:write'], crs_2: ['courses:read'], dwn_1: ['downloads:read'] },
    });

    expect(scopeOf(admin)).toEqual({ ...SCOPE, reads: { org: true, content: [] } });
    expect(scopeOf(tutor)).toEqual({
      ...SCOPE,
      reads: { org: false, content: ['crs_1', 'crs_2'] },
    });
    expect(scopeOf(member)).toEqual({ ...SCOPE, reads: { org: false, content: [] } });
    expect(
      scopeOf(actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['downloads:read'] })),
    ).toEqual({ ...SCOPE, reads: { org: false, content: [] } });
  });

  it.each(downloadReads)('%s puts what downloads:read covers in the scope', (_name, scopeOf) => {
    const admin = actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['downloads:write'] });
    const editor = actorWith({
      id: 'ou_emma',
      orgId: 'org_acme',
      content: { dwn_1: ['downloads:read'], crs_1: ['courses:read'] },
    });

    expect(scopeOf(admin)).toMatchObject({ ...SCOPE, reads: { org: true, content: [] } });
    expect(scopeOf(editor)).toMatchObject({ ...SCOPE, reads: { org: false, content: ['dwn_1'] } });
    expect(scopeOf(member)).toMatchObject({ ...SCOPE, reads: { org: false, content: [] } });
  });

  it('counts the people who hold a download only for a caller with access:read', () => {
    const reader = actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['access:read'] });

    expect(contentQueryAccess.getDownload(reader, 'dwn_1')).toEqual({
      ...SCOPE,
      reads: { org: false, content: [] },
      countsAccess: true,
    });
    expect(contentQueryAccess.getDownload(member, 'dwn_1')).toEqual({
      ...SCOPE,
      reads: { org: false, content: [] },
      countsAccess: false,
    });
  });

  it.each(bundleReads)('%s needs bundles:read', (_name, scopeOf) => {
    const reader = actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['bundles:read'] });

    expect(scopeOf(reader)).toEqual(SCOPE);
    expect(() => scopeOf(member)).toThrow(ForbiddenError);
    expect(() => scopeOf(actorWith({ org: ['courses:read'] }))).toThrow(ForbiddenError);
  });

  describe('listContent', () => {
    const james = actorWith({
      id: 'ou_james',
      orgId: 'org_acme',
      content: { crs_1: ['courses:read', 'courses:write'] },
    });

    it('lists every type to a caller who reads them all', () => {
      const owner = actorWith({ id: 'ou_emma', orgId: 'org_acme', owner: true });

      expect(contentQueryAccess.listContent(owner, PAGE)).toEqual({
        ...SCOPE,
        types: [
          { type: 'course', reads: { org: true, content: [] } },
          { type: 'download', reads: { org: true, content: [] } },
          { type: 'community', reads: { org: true, content: [] } },
          { type: 'event', reads: { org: true, content: [] } },
        ],
      });
    });

    it('keeps the types a caller may read, each limited to the items they hold it on', () => {
      const moderator = actorWith({
        id: 'ou_emma',
        orgId: 'org_acme',
        content: {
          cmy_1: ['communities:moderate'],
          cmy_2: ['communities:read'],
          crs_1: ['courses:read'],
        },
      });

      expect(contentQueryAccess.listContent(moderator, PAGE).types).toEqual([
        { type: 'course', reads: { org: false, content: ['crs_1'] } },
        { type: 'community', reads: { org: false, content: ['cmy_2'] } },
      ]);
      expect(() =>
        contentQueryAccess.listContent(
          actorWith({ orgId: 'org_acme', content: { cmy_1: ['communities:moderate'] } }),
          { ...PAGE, type: ['community'] },
        ),
      ).toThrow(ForbiddenError);
      expect(
        contentQueryAccess.listContent(james, { ...PAGE, type: ['course', 'course'] }).types,
      ).toEqual([{ type: 'course', reads: { org: false, content: ['crs_1'] } }]);
    });

    it('refuses a type the caller may not read, and a caller who may read none', () => {
      expect(() =>
        contentQueryAccess.listContent(james, { ...PAGE, type: ['course', 'download'] }),
      ).toThrow(ForbiddenError);
      expect(() => contentQueryAccess.listContent(member, PAGE)).toThrow(ForbiddenError);
    });
  });

  it('getCommunityNotificationCategories needs communities:read on the community', () => {
    const host = actorWith({
      id: 'ou_emma',
      orgId: 'org_acme',
      content: { cmy_1: ['communities:read'] },
    });

    expect(contentQueryAccess.getCommunityNotificationCategories(host, 'cmy_1')).toEqual(SCOPE);
    expect(() => contentQueryAccess.getCommunityNotificationCategories(host, 'cmy_2')).toThrow(
      ForbiddenError,
    );
  });
});
