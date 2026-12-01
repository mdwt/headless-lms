import type { PermissionReach } from '../content/index.js';
import type { Actor } from '../shared/actor.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type {
  CommunityNotificationSettings,
  DeviceDetail,
  DeviceListItem,
  NotificationSettings,
  ProfileDetail,
} from '../types/index.js';

export interface NotificationSettingsScope extends QueryScope {
  moderator: boolean;
}

export interface CommunityNotificationSettingsScope extends NotificationSettingsScope {
  reads: PermissionReach;
  moderates: PermissionReach;
}

export interface IdentityQueries {
  listDevices(scope: QueryScope): Promise<DeviceListItem[]>;
  getDevice(deviceId: string, scope: QueryScope): Promise<DeviceDetail>;
  getProfile(scope: QueryScope): Promise<ProfileDetail>;
  getNotificationSettings(scope: NotificationSettingsScope): Promise<NotificationSettings>;
  getCommunityNotificationSettings(
    communityId: string,
    scope: CommunityNotificationSettingsScope,
  ): Promise<CommunityNotificationSettings>;
}

function ownScope(actor: Actor): QueryScope {
  return { orgId: actor.orgId, viewerId: actor.id };
}

function orgSettingsScope(actor: Actor): NotificationSettingsScope {
  return { ...ownScope(actor), moderator: actor.permissions.anywhere('courses:moderate') };
}

function communitySettingsScope(
  actor: Actor,
  communityId: string,
): CommunityNotificationSettingsScope {
  return {
    ...ownScope(actor),
    moderator: actor.permissions.has('communities:moderate', communityId),
    reads: actor.permissions.where('communities:read'),
    moderates: actor.permissions.where('communities:moderate'),
  };
}

export const identityQueryAccess: QueryAccess<IdentityQueries> = {
  listDevices: ownScope,
  getDevice: ownScope,
  getProfile: ownScope,
  getNotificationSettings: orgSettingsScope,
  getCommunityNotificationSettings: communitySettingsScope,
};
