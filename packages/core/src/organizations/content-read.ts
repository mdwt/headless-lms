import type { EffectivePermissions } from '../shared/actor.js';
import type { ContentType, Permission } from '../types/index.js';

const READ_OF = {
  course: 'courses:read',
  download: 'downloads:read',
  community: 'communities:read',
  event: 'events:read',
  bundle: 'bundles:read',
} as const satisfies Record<ContentType | 'bundle', Permission>;

export function readsContent(
  permissions: EffectivePermissions,
  type: ContentType | 'bundle',
  id: string,
): boolean {
  return type === 'bundle' ? permissions.has(READ_OF.bundle) : permissions.has(READ_OF[type], id);
}
