import type { EffectivePermissions } from '../shared/actor.js';

export type ReviewedItem = { communityId: string } | { courseId: string };

export function skipsReview(permissions: EffectivePermissions, item: ReviewedItem): boolean {
  return 'communityId' in item
    ? permissions.has('communities:moderate', item.communityId)
    : permissions.has('courses:moderate', item.courseId);
}

export function isTeam(permissions: EffectivePermissions, itemId: string): boolean {
  return permissions.roleOn(itemId).team || permissions.roleOn().team;
}

