import type { Actor, EffectivePermissions } from '../../shared/actor.js';
import type { QueryScope } from '../../shared/queries.js';

export type PermissionReach = ReturnType<EffectivePermissions['where']>;

export interface ContentReach {
  reads: PermissionReach;
  moderates: PermissionReach;
}

export interface CommunityScope extends QueryScope {
  communities: ContentReach;
}

export function communityReach(actor: Actor): ContentReach {
  return {
    reads: actor.permissions.where('communities:read'),
    moderates: actor.permissions.where('communities:moderate'),
  };
}

export function communityScope(actor: Actor): CommunityScope {
  return { orgId: actor.orgId, viewerId: actor.id, communities: communityReach(actor) };
}
