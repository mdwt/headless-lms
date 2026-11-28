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

export interface ReadScope {
  course: { org: boolean; content: string[] };
  download: { org: boolean; content: string[] };
  community: { org: boolean; content: string[] };
  event: { org: boolean; content: string[] };
  bundle: boolean;
}

export function readScopeOf(permissions: EffectivePermissions): ReadScope {
  return {
    course: permissions.where(READ_OF.course),
    download: permissions.where(READ_OF.download),
    community: permissions.where(READ_OF.community),
    event: permissions.where(READ_OF.event),
    bundle: permissions.has(READ_OF.bundle),
  };
}
