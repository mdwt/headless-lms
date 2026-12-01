import type { Actor } from '../shared/actor.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type { DeviceDetail, DeviceListItem, ProfileDetail } from '../types/index.js';

export interface IdentityQueries {
  listDevices(scope: QueryScope): Promise<DeviceListItem[]>;
  getDevice(deviceId: string, scope: QueryScope): Promise<DeviceDetail>;
  getProfile(scope: QueryScope): Promise<ProfileDetail>;
}

function ownScope(actor: Actor): QueryScope {
  return { orgId: actor.orgId, viewerId: actor.id };
}

export const identityQueryAccess: QueryAccess<IdentityQueries> = {
  listDevices: ownScope,
  getDevice: ownScope,
  getProfile: ownScope,
};
