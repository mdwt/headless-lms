import { describe, expect, it } from 'vitest';
import { actorWith } from '../organizations/index.js';
import { ForbiddenError } from '../shared/errors.js';
import { progressQueryAccess } from './queries.js';

const who = { id: 'ou_emma', orgId: 'org_acme' };
const base = { orgId: 'org_acme', viewerId: 'ou_emma' };

describe('progressQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(progressQueryAccess).sort()).toEqual([
      'getCourseAnalytics',
      'getCourseProgress',
      'getMemberProgressSummary',
      'getPersonProgress',
    ]);
  });

  it('getMemberProgressSummary refuses nobody and scopes the query to the caller', () => {
    expect(progressQueryAccess.getMemberProgressSummary(actorWith(who))).toEqual(base);
  });

  it('getCourseProgress refuses nobody, and tells the query whether the caller reads the course', () => {
    const learner = actorWith(who);
    const instructor = actorWith({ ...who, content: { crs_1: ['courses:read'] } });
    const staff = actorWith({ ...who, org: ['courses:read'] });

    expect(progressQueryAccess.getCourseProgress(learner, 'crs_1')).toEqual({
      ...base,
      readsCourse: false,
    });
    expect(progressQueryAccess.getCourseProgress(instructor, 'crs_1')).toEqual({
      ...base,
      readsCourse: true,
    });
    expect(progressQueryAccess.getCourseProgress(instructor, 'crs_2')).toEqual({
      ...base,
      readsCourse: false,
    });
    expect(progressQueryAccess.getCourseProgress(staff, 'crs_2')).toEqual({
      ...base,
      readsCourse: true,
    });
  });

  it('getPersonProgress needs people:read on the org', () => {
    expect(
      progressQueryAccess.getPersonProgress(actorWith({ ...who, org: ['people:read'] }), 'ou_1'),
    ).toEqual(base);
    expect(() => progressQueryAccess.getPersonProgress(actorWith(who), 'ou_emma')).toThrow(
      ForbiddenError,
    );
    expect(() =>
      progressQueryAccess.getPersonProgress(
        actorWith({ ...who, content: { crs_1: ['progress:read'] } }),
        'ou_1',
      ),
    ).toThrow(ForbiddenError);
  });

  it('getCourseAnalytics needs progress:read on the course or the org', () => {
    const instructor = actorWith({ ...who, content: { crs_1: ['progress:read'] } });
    const staff = actorWith({ ...who, org: ['progress:read'] });

    expect(progressQueryAccess.getCourseAnalytics(instructor, 'crs_1')).toEqual(base);
    expect(progressQueryAccess.getCourseAnalytics(staff, 'crs_2')).toEqual(base);
    expect(() => progressQueryAccess.getCourseAnalytics(instructor, 'crs_2')).toThrow(
      ForbiddenError,
    );
    expect(() =>
      progressQueryAccess.getCourseAnalytics(actorWith({ org: ['courses:read'] }), 'crs_1'),
    ).toThrow(ForbiddenError);
  });
});
