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
  listMemberDevices(scope: QueryScope): Promise<DeviceListItem[]>;
  getMemberDevice(deviceId: string, scope: QueryScope): Promise<DeviceDetail>;
  getMemberProfile(scope: QueryScope): Promise<ProfileDetail>;
  getMemberNotificationSettings(scope: NotificationSettingsScope): Promise<NotificationSettings>;
  getMemberCommunityNotificationSettings(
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
  listMemberDevices: scopeOf,
  getMemberDevice: scopeOf,
  getMemberProfile: scopeOf,
  getMemberNotificationSettings: orgSettingsScope,
  getMemberCommunityNotificationSettings: communitySettingsScope,
};
