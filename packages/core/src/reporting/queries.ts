import type { Actor } from '../shared/actor.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type { CommunityAnalytics, Overview } from '../types/index.js';

export interface ReportingQueries {
  getOverview(scope: QueryScope): Promise<Overview>;
  getCommunityAnalytics(communityId: string, scope: QueryScope): Promise<CommunityAnalytics>;
}

function scopeOf(actor: Actor): QueryScope {
  return { orgId: actor.orgId, viewerId: actor.id };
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
