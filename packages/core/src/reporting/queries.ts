import { scopeOf, type QueryAccess, type QueryScope } from '../shared/queries.js';
import type { CommunityAnalytics, Overview } from '../types/index.js';

export interface ReportingQueries {
  getOverview(scope: QueryScope): Promise<Overview>;
  getCommunityAnalytics(communityId: string, scope: QueryScope): Promise<CommunityAnalytics>;
}

export const reportingQueryAccess: QueryAccess<ReportingQueries> = {
  getOverview: (actor) => {
    actor.permissions.require('analytics:read');
    return scopeOf(actor);
  },
  getCommunityAnalytics: (actor, communityId) => {
    actor.permissions.require('communities:moderate', communityId);
    return scopeOf(actor);
  },
};
