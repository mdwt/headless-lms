import { sql } from "drizzle-orm";
import type { FileUrls } from "@headless-lms/core/assets";
import type {
  CommunityNotificationSettingsScope,
  IdentityQueries,
  NotificationSettingsCatalog,
  NotificationSettingsScope,
} from "@headless-lms/core/identity";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  CommunityNotificationSettings,
  DeviceDetail,
  DeviceListItem,
  NotificationSettings,
  ProfileDetail,
} from "@headless-lms/core/types";
import type { QueryDb } from "./db.js";
import {
  getMemberCommunityNotificationSettings,
  getMemberNotificationSettings,
} from "./identity/notification-settings.js";
import { toDate } from "../sql/values.js";
import { translateDbErrors } from "../repositories/pg-errors.js";

export interface IdentityQueryPorts {
  fileUrls: Pick<FileUrls, "publicImage">;
  notifications: NotificationSettingsCatalog;
}

type DeviceRecord = {
  id: string;
  provider: DeviceListItem["provider"];
  token: string;
  p256dh: string | null;
  auth: string | null;
  app_id: string | null;
  environment: DeviceListItem["environment"];
  last_seen_at: Date | string;
};

type ProfileRecord = {
  user_id: string;
  display_name: string | null;
  headline: string | null;
  bio: string | null;
  image_asset_id: string | null;
  extra: ProfileDetail["extra"];
  created_at: Date | string | null;
  updated_at: Date | string | null;
};

export class DrizzleIdentityQueries implements IdentityQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: IdentityQueryPorts,
  ) {}

  listMemberDevices(scope: QueryScope): Promise<DeviceListItem[]> {
    return this.readDevices(scope);
  }

  async getMemberDevice(deviceId: string, scope: QueryScope): Promise<DeviceDetail> {
    const [device] = await this.readDevices(scope, deviceId);
    if (!device) {
      throw new NotFoundError("Device", deviceId);
    }
    return device;
  }

  async getMemberProfile(scope: QueryScope): Promise<ProfileDetail> {
    const result = await this.db.execute<ProfileRecord>(sql`
      select ou.user_id, up.display_name, up.headline, up.bio,
        case when up.image_asset_org_id = ou.org_id then up.image_asset_id end as image_asset_id,
        coalesce(up.extra, '{}'::jsonb) as extra, up.created_at, up.updated_at
      from org_users ou
      left join user_profiles up on up.user_id = ou.user_id
      where ou.org_id = ${scope.orgId} and ou.id = ${scope.viewerId}
    `);
    const [row] = result.rows;
    if (!row) {
      throw new NotFoundError("Profile", scope.viewerId);
    }
    return {
      userId: row.user_id,
      displayName: row.display_name,
      headline: row.headline,
      bio: row.bio,
      imageAssetId: row.image_asset_id,
      imageUrl: row.image_asset_id
        ? this.ports.fileUrls.publicImage(scope.orgId, scope.viewerId, row.image_asset_id)
        : null,
      extra: row.extra,
      createdAt: toDate(row.created_at),
      updatedAt: toDate(row.updated_at),
    };
  }

  getMemberNotificationSettings(scope: NotificationSettingsScope): Promise<NotificationSettings> {
    return getMemberNotificationSettings(this.db, this.ports.notifications, scope);
  }

  getMemberCommunityNotificationSettings(
    communityId: string,
    scope: CommunityNotificationSettingsScope,
  ): Promise<CommunityNotificationSettings> {
    return getMemberCommunityNotificationSettings(this.db, this.ports.notifications, communityId, scope);
  }

  private async readDevices(scope: QueryScope, deviceId?: string): Promise<DeviceListItem[]> {
    const result = await this.db.execute<DeviceRecord>(sql`
      select d.id, d.provider, d.token, d.p256dh, d.auth, d.app_id, d.environment, d.last_seen_at
      from devices d
      join org_users ou on ou.org_id = d.org_id and ou.user_id = d.user_id
      where d.org_id = ${scope.orgId} and ou.id = ${scope.viewerId}
        ${deviceId === undefined ? sql`` : sql`and d.id = ${deviceId}`}
      order by d.last_seen_at desc, d.id
    `);
    return result.rows.map((row) => ({
      id: row.id,
      provider: row.provider,
      token: row.token,
      p256dh: row.p256dh,
      auth: row.auth,
      appId: row.app_id,
      environment: row.environment,
      lastSeenAt: toDate(row.last_seen_at),
    }));
  }
}

translateDbErrors(DrizzleIdentityQueries);
