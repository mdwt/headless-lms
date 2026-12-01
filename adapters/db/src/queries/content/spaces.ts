import { sql, type SQL } from "drizzle-orm";
import type { SpacesScope } from "@headless-lms/core/content";
import { spaceSettingsDefaults } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  ContentType,
  SpaceAccessRule,
  SpaceDetail,
  SpaceListItem,
  SpaceMemberStatus,
  SpaceSettings,
  SubscriptionState,
} from "@headless-lms/core/types";
import {
  communityMember,
  covers,
  holdsCommunityGrant,
  opensEverySpace,
  opensSpace,
  personStanding,
  viewerStanding,
} from "../access.js";
import { subscriptionLapsed } from "../../sql/discussion.js";
import type { QueryDb } from "../db.js";
import { toDate } from "../../sql/values.js";
import { imageUrl } from "./images.js";
import type { ContentQueryPorts } from "../content.js";

interface TopicRecord {
  orgId: string;
  id: string;
  spaceId: string;
  name: string;
  seq: number;
  createdAt: string;
  updatedAt: string;
}

interface LinkRecord {
  orgId: string;
  id: string;
  spaceId: string;
  contentId: string;
  seq: number;
  createdAt: string;
  updatedAt: string;
  type: ContentType;
  title: string;
}

type SpaceRecord = {
  community_published: boolean;
  org_id: string;
  id: string | null;
  community_id: string;
  name: string;
  description: string;
  seq: number;
  access_rule: SpaceAccessRule;
  capacity: number | null;
  settings: SpaceSettings;
  cover_asset_id: string | null;
  background_asset_id: string | null;
  icon_asset_id: string | null;
  cover_key: string | null;
  background_key: string | null;
  icon_key: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  topics: TopicRecord[];
  links: LinkRecord[];
  member_count: number;
  standing: SpaceMemberStatus | null;
  locked: boolean;
  full: boolean;
  subscription_state: SubscriptionState | null;
  muted_until: Date | string | null;
};

type FoundSpace = SpaceRecord & { id: string };

function linkShown(scope: SpacesScope): SQL {
  const reads = (type: ContentType) =>
    sql`(item.type = ${type} and ${covers(scope.linked[type], sql`sl.content_id`)})`;
  return sql`(
    community.reads
    or coalesce(course.status, download.status, linked.status, event.status) = 'published'
    or ${reads("course")}
    or ${reads("download")}
    or ${reads("community")}
    or ${reads("event")}
  )`;
}

async function readSpaces(
  db: QueryDb,
  ports: ContentQueryPorts,
  scope: SpacesScope,
  target: { communityId: string } | { spaceId: string },
): Promise<SpaceRecord[]> {
  const spaceId = "spaceId" in target ? target.spaceId : undefined;
  const communityId =
    "communityId" in target
      ? sql`${target.communityId}`
      : sql`(select one.community_id from spaces one where one.org_id = ${scope.orgId} and one.id = ${target.spaceId})`;
  const orgId = scope.orgId;
  const org = sql`${orgId}`;
  const standing = viewerStanding(scope);
  const defaults = ports.roles.defaults;
  const result = await db.execute<SpaceRecord>(sql`
    with community as (
      select c.org_id, c.id, c.status = 'published' as published,
        ${standing.at(sql`c.id`).reads} as reads,
        ${opensEverySpace(standing, sql`c.id`)} as every_space
      from communities c
      where c.org_id = ${orgId}
        and c.id = ${communityId}
        and ${communityMember(standing, sql`c.id`)}
    )
    select community.published as community_published,
      s.org_id, s.id, s.community_id, s.name, s.seq, s.access_rule,
      s.cover_asset_id, s.background_asset_id, s.icon_asset_id,
      cover.key as cover_key, background.key as background_key, icon.key as icon_key,
      s.created_at, s.updated_at,
      s.description, s.capacity,
      ${JSON.stringify(spaceSettingsDefaults)}::jsonb || coalesce(s.settings, '{}'::jsonb) as settings,
      coalesce(topics.rows, '[]'::json) as topics,
      coalesce(links.rows, '[]'::json) as links,
      case when s.access_rule = 'all_members' then coalesce(members.total, 0)
        else coalesce(seated.total, 0) end as member_count,
      place.status as standing,
      not coalesce(access.opens, false) as locked,
      coalesce(s.capacity is not null and seated.total >= s.capacity, false) as "full",
      case when access.opens then sub.state end as subscription_state,
      case when access.opens then sub.muted_until end as muted_until
    from community
    ${spaceId === undefined ? sql`left join` : sql`join`} spaces s
      on s.org_id = community.org_id
      and s.community_id = community.id
      ${spaceId === undefined ? sql`` : sql`and s.id = ${spaceId}`}
      and (
        community.every_space
        or s.access_rule <> 'by_invite'
        or exists (
          select 1 from space_members seen
          where seen.org_id = s.org_id
            and seen.space_id = s.id
            and seen.org_user_id = ${scope.viewerId}
            and seen.status <> 'revoked'
        )
      )
    left join space_members place
      on place.org_id = s.org_id and place.space_id = s.id and place.org_user_id = ${scope.viewerId}
    left join lateral (
      select ${opensSpace(standing, sql`s.id`)} as opens
    ) access on true
    left join lateral (
      select count(*)::int as total
      from org_users ou
      where ou.org_id = community.org_id
        and ${communityMember(personStanding(defaults, org, sql`ou.id`), sql`community.id`)}
    ) members on true
    left join lateral (
      select count(*)::int as total
      from space_members seat
      where seat.org_id = s.org_id
        and seat.space_id = s.id
        and seat.status = 'active'
        and ${holdsCommunityGrant(org, sql`seat.org_user_id`, sql`s.community_id`)}
        and not ${opensEverySpace(personStanding(defaults, org, sql`seat.org_user_id`), sql`s.community_id`)}
    ) seated on true
    left join lateral (
      select json_agg(json_build_object(
          'orgId', t.org_id,
          'id', t.id,
          'spaceId', t.space_id,
          'name', t.name,
          'seq', t.seq,
          'createdAt', t.created_at,
          'updatedAt', t.updated_at)
        order by t.seq, t.id) as rows
      from space_topics t
      where t.org_id = s.org_id and t.space_id = s.id
    ) topics on true
    left join lateral (
      select json_agg(json_build_object(
          'orgId', sl.org_id,
          'id', sl.id,
          'spaceId', sl.space_id,
          'contentId', sl.content_id,
          'seq', sl.seq,
          'createdAt', sl.created_at,
          'updatedAt', sl.updated_at,
          'type', item.type,
          'title', coalesce(course.title, download.title, linked.title, event.title))
        order by sl.seq, sl.id) as rows
      from space_links sl
      join content_items item on item.org_id = sl.org_id and item.id = sl.content_id
      left join courses course on course.org_id = sl.org_id and course.id = sl.content_id
      left join downloads download on download.org_id = sl.org_id and download.id = sl.content_id
      left join communities linked on linked.org_id = sl.org_id and linked.id = sl.content_id
      left join events event on event.org_id = sl.org_id and event.id = sl.content_id
      where sl.org_id = s.org_id and sl.space_id = s.id and ${linkShown(scope)}
    ) links on true
    left join subscriptions sub
      on sub.org_id = s.org_id
      and sub.org_user_id = ${scope.viewerId}
      and sub.item_type = 'space'
      and sub.item_id = s.id
      and not ${subscriptionLapsed(
        { state: sql`sub.state`, mutedUntil: sql`sub.muted_until` },
        sql`now()`,
      )}
    left join assets cover
      on cover.org_id = s.org_id and cover.id = s.cover_asset_id and cover.status = 'ready'
    left join assets background
      on background.org_id = s.org_id
      and background.id = s.background_asset_id
      and background.status = 'ready'
    left join assets icon
      on icon.org_id = s.org_id and icon.id = s.icon_asset_id and icon.status = 'ready'
    order by s.seq, s.id
  `);
  return result.rows;
}

async function toListItem(ports: ContentQueryPorts, row: FoundSpace): Promise<SpaceListItem> {
  const url = (assetId: string | null, key: string | null): Promise<string | null> =>
    imageUrl(ports, {
      orgId: row.org_id,
      ownerId: row.id,
      assetId,
      key,
      shownPublicly: row.community_published,
    });
  const [coverUrl, backgroundUrl, iconUrl] = await Promise.all([
    url(row.cover_asset_id, row.cover_key),
    url(row.background_asset_id, row.background_key),
    url(row.icon_asset_id, row.icon_key),
  ]);
  return {
    orgId: row.org_id,
    id: row.id,
    communityId: row.community_id,
    name: row.name,
    description: row.description,
    seq: row.seq,
    accessRule: row.access_rule,
    capacity: row.capacity,
    settings: row.settings,
    coverAssetId: row.cover_asset_id,
    backgroundAssetId: row.background_asset_id,
    iconAssetId: row.icon_asset_id,
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
    coverUrl,
    backgroundUrl,
    iconUrl,
    topics: row.topics.map((topic) => ({
      ...topic,
      createdAt: toDate(topic.createdAt),
      updatedAt: toDate(topic.updatedAt),
    })),
    links: row.links.map((link) => ({
      ...link,
      createdAt: toDate(link.createdAt),
      updatedAt: toDate(link.updatedAt),
    })),
    memberCount: row.member_count,
    standing: row.standing,
    locked: row.locked,
    full: row.full,
    subscription: row.subscription_state
      ? { state: row.subscription_state, mutedUntil: toDate(row.muted_until) }
      : null,
  };
}

function isSpace(row: SpaceRecord): row is FoundSpace {
  return row.id !== null;
}

export async function listSpaces(
  db: QueryDb,
  ports: ContentQueryPorts,
  communityId: string,
  scope: SpacesScope,
): Promise<SpaceListItem[]> {
  const rows = await readSpaces(db, ports, scope, { communityId });
  if (rows.length === 0) {
    throw new NotFoundError("Community", communityId);
  }
  return Promise.all(rows.filter(isSpace).map((row) => toListItem(ports, row)));
}

export async function getSpace(
  db: QueryDb,
  ports: ContentQueryPorts,
  spaceId: string,
  scope: SpacesScope,
): Promise<SpaceDetail> {
  const [row] = (await readSpaces(db, ports, scope, { spaceId })).filter(isSpace);
  if (!row) {
    throw new NotFoundError("Space", spaceId);
  }
  return toListItem(ports, row);
}
