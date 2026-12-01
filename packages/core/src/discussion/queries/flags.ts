import { communityScope, type CommunityScope, type QueryAccess } from '../../shared/queries.js';
import type { FlagsPage, FlagsQuery } from '../../types/index.js';

export interface FlagsQueries {
  listFlags(communityId: string, query: FlagsQuery, scope: CommunityScope): Promise<FlagsPage>;
}

export const flagsQueryAccess: QueryAccess<FlagsQueries> = {
  listFlags: (actor, communityId) => {
    actor.permissions.require('communities:moderate', communityId);
    return communityScope(actor);
  },
};
