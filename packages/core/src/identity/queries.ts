import type { Actor } from '../shared/actor.js';
import {
  communityScope,
  scopeOf,
  type CommunityScope,
  type QueryAccess,
  type QueryScope,
} from '../shared/queries.js';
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

export interface CommunityNotificationSettingsScope extends CommunityScope {
  moderator: boolean;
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

function orgSettingsScope(actor: Actor): NotificationSettingsScope {
  return { ...scopeOf(actor), moderator: actor.permissions.anywhere('courses:moderate') };
}

function communitySettingsScope(
  actor: Actor,
  communityId: string,
): CommunityNotificationSettingsScope {
  return {
    ...communityScope(actor),
    moderator: actor.permissions.has('communities:moderate', communityId),
  };
}

export const identityQueryAccess: QueryAccess<IdentityQueries> = {
  listDevices: scopeOf,
  getDevice: scopeOf,
  getProfile: scopeOf,
  getNotificationSettings: orgSettingsScope,
  getCommunityNotificationSettings: communitySettingsScope,
};
