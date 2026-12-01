import { sql, type SQL } from "drizzle-orm";
import {
  notificationSettingsCategories,
  type CommunityNotificationSettingsScope,
  type NotificationSettingsCatalog,
  type NotificationSettingsScope,
} from "@headless-lms/core/identity";
import { digestScheduleSchema } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  CommunityNotificationSettings,
  NotificationSettings,
  StoredSetting,
} from "@headless-lms/core/types";
import { communityMemberWith, opensSpaceWith } from "../access.js";
import { CONTENT_SETTINGS } from "../content/reach.js";
import type { QueryDb } from "../db.js";
import { standingOf } from "../reach.js";

const ORGANIZATIONS_SETTINGS = "organizations";

type OrgSettingsRecord = {
  categories: unknown;
  settings: StoredSetting[];
};

type CommunitySettingsRecord = OrgSettingsRecord & {
  digest: unknown;
  spaces: { spaceId: string; name: string }[];
};

function storedSettings(scope: QueryScope, communityId: SQL): SQL<StoredSetting[]> {
  return sql<StoredSetting[]>`coalesce((
    select json_agg(json_build_object(
      'communityId', ns.community_id,
      'spaceId', ns.space_id,
      'category', ns.category,
      'channel', ns.channel,
      'enabled', ns.enabled
    ) order by ns.category, ns.channel, ns.space_id nulls first)
    from notification_settings ns
    join org_users ns_owner on ns_owner.org_id = ns.org_id and ns_owner.user_id = ns.user_id
    where ns.org_id = ${scope.orgId}
      and ns_owner.id = ${scope.viewerId}
      and ns.community_id is not distinct from ${communityId}
  ), '[]'::json)`;
}

export async function getNotificationSettings(
  db: QueryDb,
  catalog: NotificationSettingsCatalog,
  scope: NotificationSettingsScope,
): Promise<NotificationSettings> {
  const result = await db.execute<OrgSettingsRecord>(sql`
    select st.value -> 'notificationCategories' as categories,
      ${storedSettings(scope, sql`null::text`)} as settings
    from organizations o
    left join settings st
      on st.org_id = o.id and st.namespace = ${ORGANIZATIONS_SETTINGS} and st.scope_id = o.id
    where o.id = ${scope.orgId}
  `);
  const [row] = result.rows;
  if (!row) {
    throw new NotFoundError("Organization", scope.orgId);
  }
  return {
    categories: notificationSettingsCategories(catalog, {
      list: "org",
      storedCategories: row.categories,
      settings: row.settings,
      spaces: [],
      moderator: scope.moderator,
    }),
  };
}

export async function getCommunityNotificationSettings(
  db: QueryDb,
  catalog: NotificationSettingsCatalog,
  communityId: string,
  scope: CommunityNotificationSettingsScope,
): Promise<CommunityNotificationSettings> {
  const org = sql`${scope.orgId}`;
  const viewer = sql`${scope.viewerId}`;
  const standing = standingOf(scope.communities, scope);
  const result = await db.execute<CommunitySettingsRecord>(sql`
    select st.value -> 'notificationCategories' as categories,
      st.value -> 'digest' as digest,
      ${storedSettings(scope, sql`c.id`)} as settings,
      coalesce((
        select json_agg(json_build_object('spaceId', s.id, 'name', s.name) order by s.seq)
        from spaces s
        where s.org_id = c.org_id
          and s.community_id = c.id
          and ${opensSpaceWith(standing, org, viewer, sql`s.id`)}
      ), '[]'::json) as spaces
    from communities c
    left join settings st
      on st.org_id = c.org_id and st.namespace = ${CONTENT_SETTINGS} and st.scope_id = c.id
    where c.org_id = ${org}
      and c.id = ${communityId}
      and ${communityMemberWith(standing, org, viewer, sql`c.id`)}
  `);
  const [row] = result.rows;
  if (!row) {
    throw new NotFoundError("Community", communityId);
  }
  const digest = digestScheduleSchema.safeParse(row.digest);
  return {
    communityId,
    digest: digest.success ? digest.data : null,
    categories: notificationSettingsCategories(catalog, {
      list: "community",
      storedCategories: row.categories,
      settings: row.settings,
      spaces: row.spaces,
      moderator: scope.moderator,
    }),
  };
}
