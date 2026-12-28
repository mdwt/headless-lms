import { describe, expect, it } from 'vitest';
import { actorWith } from '../organizations/index.js';
import { ForbiddenError } from '../shared/errors.js';
import { reportingQueryAccess } from './queries.js';

const who = { id: 'ou_emma', orgId: 'org_acme' };
const base = { orgId: 'org_acme', viewerId: 'ou_emma' };

describe('reportingQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(reportingQueryAccess).sort()).toEqual([
      'getCommunityAnalytics',
      'getOverview',
    ]);
  });

  it('getOverview needs analytics:read on the org', () => {
    expect(
      reportingQueryAccess.getOverview(actorWith({ ...who, org: ['analytics:read'] })),
    ).toEqual(base);
    expect(() => reportingQueryAccess.getOverview(actorWith(who))).toThrow(ForbiddenError);
    expect(() =>
      reportingQueryAccess.getOverview(actorWith({ ...who, org: ['courses:read'] })),
    ).toThrow(ForbiddenError);
  });

  it('getCommunityAnalytics needs communities:moderate on the community or the org', () => {
    const host = actorWith({ ...who, content: { cmy_1: ['communities:moderate'] } });
    const staff = actorWith({ ...who, org: ['communities:moderate'] });

    expect(reportingQueryAccess.getCommunityAnalytics(host, 'cmy_1')).toEqual({
      ...base,
      communities: {
        reads: { org: false, content: [] },
        moderates: { org: false, content: ['cmy_1'] },
      },
    });
    expect(reportingQueryAccess.getCommunityAnalytics(staff, 'cmy_2')).toEqual({
      ...base,
      communities: { reads: { org: false, content: [] }, moderates: { org: true, content: [] } },
    });
    expect(() => reportingQueryAccess.getCommunityAnalytics(host, 'cmy_2')).toThrow(ForbiddenError);
    expect(() => reportingQueryAccess.getCommunityAnalytics(actorWith(who), 'cmy_1')).toThrow(
      ForbiddenError,
    );
    expect(() =>
      reportingQueryAccess.getCommunityAnalytics(
        actorWith({ ...who, org: ['communities:read'] }),
        'cmy_1',
      ),
    ).toThrow(ForbiddenError);
  });
});
