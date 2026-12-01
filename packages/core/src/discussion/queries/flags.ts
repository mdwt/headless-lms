import type { QueryAccess } from '../../shared/queries.js';
import type { FlagCounts, FlaggedItem, FlagsQuery, Page } from '../../types/index.js';
import { communityScope, type CommunityScope } from './scope.js';

export interface FlagsPage extends Page<FlaggedItem> {
  counts: FlagCounts;
}

export interface FlagsQueries {
  listFlags(communityId: string, query: FlagsQuery, scope: CommunityScope): Promise<FlagsPage>;
}

export const flagsQueryAccess: QueryAccess<FlagsQueries> = {
  listFlags: (actor, communityId) => {
    actor.permissions.require('communities:moderate', communityId);
    return communityScope(actor);
  },
};
