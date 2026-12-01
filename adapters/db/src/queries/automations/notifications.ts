import { sql, type SQL } from "drizzle-orm";
import type { FileUrls } from "@headless-lms/core/assets";
import {
  MENTION_PATTERN,
  UNNAMED_MENTION,
  notificationExcerpt,
  type NotificationsScope,
} from "@headless-lms/core/automations";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  JsonValue,
  NotificationDetail,
  NotificationFilter,
  NotificationItem,
  NotificationListItem,
  NotificationListPage,
  NotificationsQuery,
  NotificationUnreadCounts,
  Reason,
  Scope,
} from "@headless-lms/core/types";
import {
  communityMemberWith,
  holdsActiveGrant,
  opensSpaceWith,
  type CommunityStandingOf,
} from "../access.js";
import { CONTENT_SETTINGS, covers, standingOfViewer } from "../content/reach.js";
import type { QueryDb } from "../db.js";
import { eventSeen, eventTypeOf } from "../event-sight.js";
import { personBadge, textArray, toDate } from "../organizations/sql.js";
import { pageBounds, type Counted, type PageRequest } from "../page.js";

export interface AutomationsQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
}

type SubjectType = NotificationItem["type"];

type ItemColumns<P extends string> = {
  [K in `${P}_type`]: SubjectType | null;
} & {
  [K in `${P}_id`]: string | null;
} & {
  [K in `${P}_title`]: string | null;
} & {
  [K in `${P}_body`]: string | null;
} & {
  [K in `${P}_names`]: Record<string, string> | null;
};

type NotificationRecord = ItemColumns<"subject"> &
  ItemColumns<"parent"> & {
    id: string;
    type: string;
    scope: Scope;
    reasons: Reason[];
    matched_reason: Reason;
    category: string;
    display: Record<string, JsonValue>;
    community_id: string | null;
    community_title: string | null;
    space_id: string | null;
    space_name: string | null;
    actor_id: string | null;
    actor_name: string | null;
    actor_image_asset_id: string | null;
    actor_team: boolean | null;
    actor_role_name: string | null;
    created_at: Date | string;
    read_at: Date | string | null;
  };

type PagedRecord = Counted & { unread: number } & (
    | NotificationRecord
    | { [K in keyof NotificationRecord]: null }
  );

type CountsRecord = {
  org: number;
  communities: { communityId: string; unread: number }[];
};

interface Viewer {
  org: SQL;
  viewer: SQL;
  standing: CommunityStandingOf;
  scope: NotificationsScope;
  ports: AutomationsQueryPorts;
}

function viewerOf(scope: NotificationsScope, ports: AutomationsQueryPorts): Viewer {
  return {
    org: sql`${scope.orgId}`,
    viewer: sql`${scope.viewerId}`,
    standing: standingOfViewer({
      reads: scope.reads.community,
      moderates: scope.moderates.community,
    }),
    scope,
    ports,
  };
}

function activityTitle(activity: SQL): SQL<string> {
  return sql<string>`case when jsonb_typeof(${activity}.settings -> 'title') = 'string'
    then ${activity}.settings ->> 'title' else '' end`;
}

function activityPublished(activity: SQL): SQL {
  return sql`coalesce(${activity}.settings -> 'published' <> 'false'::jsonb, true)`;
}

function postShown(v: Viewer, post: SQL): SQL {
  return sql`(
    ${opensSpaceWith(v.standing, v.org, v.viewer, sql`${post}.space_id`)}
    and (
      ${post}.org_user_id = ${v.viewer}
      or ${post}.status = 'published'
      or (
        ${post}.status in ('pending', 'removed')
        and ${v.standing(sql`${post}.community_id`).moderates}
      )
    )
  )`;
}

function chatTitle(v: Viewer, chatId: SQL): SQL<string | null> {
  const name = personBadge(v.ports.roles.defaults, v.org, sql`ct_part.org_user_id`, sql`null`);
  return sql<string | null>`(
    select case
      when bool_or(ct_part.org_user_id <> ${v.viewer}) then string_agg(
        coalesce(ct_name.display_name, ${UNNAMED_MENTION}),
        ', ' order by ct_part.org_user_id collate "C"
      ) filter (where ct_part.org_user_id <> ${v.viewer})
      when bool_or(ct_chat.kind = 'group') then 'Group chat'
    end
    from chats ct_chat
    join chat_users ct_part
      on ct_part.org_id = ct_chat.org_id
      and ct_part.chat_id = ct_chat.id
      and ct_part.left_at is null
    left join lateral ${name} ct_name on true
    where ct_chat.org_id = ${v.org} and ct_chat.id = ${chatId}
    having bool_or(ct_part.org_user_id = ${v.viewer})
  )`;
}

function mentionNames(v: Viewer, body: SQL): SQL<Record<string, string>> {
  const named = personBadge(v.ports.roles.defaults, v.org, sql`mn_token.id`, sql`null`);
  return sql<Record<string, string>>`(
    select coalesce(jsonb_object_agg(mn_person.id, mn_person.display_name), '{}'::jsonb)
    from (
      select distinct mn_match.parts[1] as id
      from regexp_matches(${body}, ${MENTION_PATTERN}, 'g') as mn_match(parts)
    ) mn_token
    join lateral ${named} mn_person on true
    where mn_person.display_name is not null
  )`;
}

function itemOf(v: Viewer, type: SQL, id: SQL): SQL {
  const { org, viewer, scope } = v;
  const reads = scope.reads;
  const grantOpens = (contentId: SQL) => holdsActiveGrant(org, viewer, contentId);
  return sql`(
    select it_found.title, it_found.body,
      case when it_found.body is null then null
        else ${mentionNames(v, sql`it_found.body`)} end as names
    from (
      select it_course.title, null::text as body
      from courses it_course
      where ${type} = 'course' and it_course.org_id = ${org} and it_course.id = ${id}
        and (
          ${covers(reads.course, sql`it_course.id`)}
          or (it_course.status = 'published' and ${grantOpens(sql`it_course.id`)})
        )
      union all
      select ${activityTitle(sql`it_activity`)}, null
      from activities it_activity
      left join courses it_held
        on it_held.org_id = it_activity.org_id and it_held.id = it_activity.course_id
      where ${type} = 'activity' and it_activity.org_id = ${org} and it_activity.id = ${id}
        and (
          ${covers(reads.course, sql`it_activity.course_id`)}
          or (
            it_held.status = 'published'
            and ${activityPublished(sql`it_activity`)}
            and ${grantOpens(sql`it_held.id`)}
          )
        )
      union all
      select it_download.title, null
      from downloads it_download
      where ${type} = 'download' and it_download.org_id = ${org} and it_download.id = ${id}
        and (
          ${covers(reads.download, sql`it_download.id`)}
          or (it_download.status = 'published' and ${grantOpens(sql`it_download.id`)})
        )
      union all
      select it_event.title, null
      from events it_event
      left join settings it_event_settings
        on it_event_settings.org_id = it_event.org_id
        and it_event_settings.namespace = ${CONTENT_SETTINGS}
        and it_event_settings.scope_id = it_event.id
      where ${type} = 'event' and it_event.org_id = ${org} and it_event.id = ${id}
        and ${eventSeen(
          sql`it_event.status`,
          eventTypeOf(sql`it_event_settings`),
          covers(reads.event, sql`it_event.id`),
          grantOpens(sql`it_event.id`),
        )}
      union all
      select it_bundle.name, null
      from bundles it_bundle
      where ${type} = 'bundle' and it_bundle.org_id = ${org} and it_bundle.id = ${id}
        and (
          ${reads.bundles ? sql`true` : sql`false`}
          or exists (
            select 1 from bundle_items it_bundled
            where it_bundled.org_id = it_bundle.org_id and it_bundled.bundle_id = it_bundle.id
              and ${grantOpens(sql`it_bundled.content_id`)}
          )
        )
      union all
      select it_community.title, null
      from communities it_community
      where ${type} = 'community' and it_community.org_id = ${org} and it_community.id = ${id}
        and ${communityMemberWith(v.standing, org, viewer, sql`it_community.id`)}
      union all
      select it_space.name, null
      from spaces it_space
      where ${type} = 'space' and it_space.org_id = ${org} and it_space.id = ${id}
        and ${opensSpaceWith(v.standing, org, viewer, sql`it_space.id`)}
      union all
      select it_post.title, null
      from posts it_post
      where ${type} = 'post' and it_post.org_id = ${org} and it_post.id = ${id}
        and ${postShown(v, sql`it_post`)}
      union all
      select coalesce(it_on_post.title, ${activityTitle(sql`it_lesson`)}), it_comment.body
      from comments it_comment
      left join posts it_on_post
        on it_comment.post_id is not null
        and it_on_post.org_id = it_comment.org_id
        and it_on_post.id = it_comment.post_id
        and ${postShown(v, sql`it_on_post`)}
      left join activities it_lesson
        on it_comment.post_id is null
        and it_lesson.org_id = it_comment.org_id
        and it_lesson.id = it_comment.activity_id
      where ${type} = 'comment' and it_comment.org_id = ${org} and it_comment.id = ${id}
        and (
          it_comment.status = 'published'
          or (
            it_comment.post_id is not null
            and it_comment.community_id is not null
            and ${v.standing(sql`it_comment.community_id`).moderates}
          )
          or (
            it_lesson.id is not null
            and ${covers(scope.moderates.course, sql`it_lesson.course_id`)}
          )
          or (it_comment.org_user_id = ${viewer} and it_comment.status = 'pending')
        )
        and (
          it_on_post.id is not null
          or (
            it_lesson.id is not null
            and (
              ${covers(reads.course, sql`it_lesson.course_id`)}
              or ${grantOpens(sql`it_lesson.course_id`)}
            )
          )
        )
      union all
      select it_message_chat.title, it_message.body
      from messages it_message
      cross join lateral (
        select ${chatTitle(v, sql`it_message.chat_id`)} as title
      ) it_message_chat
      where ${type} = 'message' and it_message.org_id = ${org} and it_message.id = ${id}
        and it_message.deleted_at is null
        and it_message_chat.title is not null
      union all
      select it_chat.title, null
      from (select ${chatTitle(v, id)} as title) it_chat
      where ${type} = 'chat' and it_chat.title is not null
    ) it_found
    limit 1
  )`;
}

function filterOf(filter: NotificationFilter): SQL[] {
  const conditions: SQL[] = [];
  if (filter.scope === "org") {
    conditions.push(sql`n.community_id is null`);
  }
  if (filter.scope === "community") {
    conditions.push(sql`n.community_id is not null`);
  }
  if (filter.communityId !== undefined) {
    conditions.push(
      filter.includeOrg
        ? sql`(n.community_id = ${filter.communityId} or n.community_id is null)`
        : sql`n.community_id = ${filter.communityId}`,
    );
  }
  if (filter.category && filter.category.length > 0) {
    conditions.push(sql`n.category = any(${textArray(filter.category)})`);
  }
  if (filter.reason && filter.reason.length > 0) {
    conditions.push(sql`n.reasons && ${textArray(filter.reason)}`);
  }
  if (filter.type && filter.type.length > 0) {
    conditions.push(sql`n.type = any(${textArray(filter.type)})`);
  }
  if (filter.unread === true) {
    conditions.push(sql`n.read_at is null`);
  }
  return conditions;
}

function visibleTo(v: Viewer): SQL {
  return sql`(
    select n.*
    from notifications n
    join org_users vn_viewer
      on vn_viewer.org_id = n.org_id and vn_viewer.user_id = n.user_id
    where n.org_id = ${v.org}
      and vn_viewer.id = ${v.viewer}
      and n.in_app
      and (
        n.community_id is null
        or ${communityMemberWith(v.standing, v.org, v.viewer, sql`n.community_id`)}
      )
  )`;
}

function itemColumns(v: Viewer, prefix: "subject" | "parent", type: SQL, id: SQL): SQL {
  return sql`left join lateral ${itemOf(v, type, id)} ${sql.raw(prefix)} on true`;
}

async function readPage(
  db: QueryDb,
  v: Viewer,
  conditions: SQL[],
  request: PageRequest,
): Promise<{ rows: NotificationListItem[]; total: number; unread: number }> {
  const badge = personBadge(v.ports.roles.defaults, v.org, sql`m.actor_id`, sql`m.community_id`);
  const result = await db.execute<PagedRecord>(sql`
    with matched as (
      select n.* from ${visibleTo(v)} n
      ${conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``}
    ),
    paged as (
      select m.org_id, m.id,
        (row_number() over (order by m.created_at desc, m.id desc))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(request)}
    )
    select counted.total, counted.unread, paged.ordinal as position,
      m.id, m.type, m.scope, m.reasons, m.matched_reason, m.category, m.display,
      m.community_id, community.title as community_title,
      m.space_id, space.title as space_name,
      m.actor_id, actor.display_name as actor_name, actor.image_asset_id as actor_image_asset_id,
      actor.team as actor_team, actor.role_name as actor_role_name,
      m.subject_type, m.subject_id, subject.title as subject_title,
      subject.body as subject_body, subject.names as subject_names,
      m.parent_type, m.parent_id, parent.title as parent_title,
      parent.body as parent_body, parent.names as parent_names,
      m.created_at, m.read_at
    from (
      select count(*)::int as total,
        (count(*) filter (where read_at is null))::int as unread
      from matched
    ) counted
    left join paged on true
    left join matched m on m.org_id = paged.org_id and m.id = paged.id
    left join lateral ${badge} actor on true
    left join lateral ${itemOf(v, sql`'community'`, sql`m.community_id`)} community on true
    left join lateral ${itemOf(v, sql`'space'`, sql`m.space_id`)} space on true
    ${itemColumns(v, "subject", sql`m.subject_type`, sql`m.subject_id`)}
    ${itemColumns(v, "parent", sql`m.parent_type`, sql`m.parent_id`)}
    order by paged.ordinal
  `);
  const [first] = result.rows;
  return {
    rows: result.rows.flatMap((row) => (row.id === null ? [] : [toItem(v, row)])),
    total: first?.total ?? 0,
    unread: first?.unread ?? 0,
  };
}

function itemFrom(
  type: SubjectType | null,
  id: string | null,
  title: string | null,
  body: string | null,
  names: Record<string, string> | null,
): NotificationItem | null {
  if (type === null || id === null || title === null) {
    return null;
  }
  return { type, id, title, excerpt: notificationExcerpt(type, body, names ?? {}) };
}

function toItem(v: Viewer, row: NotificationRecord): NotificationListItem {
  return {
    id: row.id,
    type: row.type,
    scope: row.scope,
    reasons: row.reasons,
    matchedReason: row.matched_reason,
    category: row.category,
    display: row.display,
    community:
      row.community_id !== null && row.community_title !== null
        ? { id: row.community_id, title: row.community_title }
        : null,
    space:
      row.space_id !== null && row.space_name !== null
        ? { id: row.space_id, name: row.space_name }
        : null,
    actor:
      row.actor_id !== null && row.actor_team !== null
        ? {
            orgUserId: row.actor_id,
            name: row.actor_name,
            imageUrl: row.actor_image_asset_id
              ? v.ports.fileUrls.publicImage(v.scope.orgId, row.actor_id, row.actor_image_asset_id)
              : null,
            team: row.actor_team,
            roleName: row.actor_role_name,
          }
        : null,
    subject: itemFrom(
      row.subject_type,
      row.subject_id,
      row.subject_title,
      row.subject_body,
      row.subject_names,
    ),
    parent: itemFrom(
      row.parent_type,
      row.parent_id,
      row.parent_title,
      row.parent_body,
      row.parent_names,
    ),
    createdAt: toDate(row.created_at),
    readAt: toDate(row.read_at),
  };
}

export async function listNotifications(
  db: QueryDb,
  ports: AutomationsQueryPorts,
  query: NotificationsQuery,
  scope: NotificationsScope,
): Promise<NotificationListPage> {
  const v = viewerOf(scope, ports);
  const page = await readPage(db, v, filterOf(query), query);
  return {
    rows: page.rows,
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
    unreadCount: page.unread,
  };
}

export async function getNotification(
  db: QueryDb,
  ports: AutomationsQueryPorts,
  notificationId: string,
  scope: NotificationsScope,
): Promise<NotificationDetail> {
  const v = viewerOf(scope, ports);
  const page = await readPage(db, v, [sql`n.id = ${notificationId}`], { page: 1, pageSize: 1 });
  const [found] = page.rows;
  if (!found) {
    throw new NotFoundError("Notification", notificationId);
  }
  return found;
}

export async function getUnreadCounts(
  db: QueryDb,
  ports: AutomationsQueryPorts,
  scope: NotificationsScope,
): Promise<NotificationUnreadCounts> {
  const v = viewerOf(scope, ports);
  const result = await db.execute<CountsRecord>(sql`
    with unread as (
      select n.community_id from ${visibleTo(v)} n
      where n.read_at is null
    )
    select
      (select count(*)::int from unread u where u.community_id is null) as org,
      coalesce((
        select json_agg(
          json_build_object('communityId', c.id, 'unread', coalesce(counted.unread, 0))
          order by c.id
        )
        from communities c
        left join (
          select u.community_id, count(*)::int as unread
          from unread u
          where u.community_id is not null
          group by u.community_id
        ) counted on counted.community_id = c.id
        where c.org_id = ${v.org}
          and ${communityMemberWith(v.standing, v.org, v.viewer, sql`c.id`)}
      ), '[]'::json) as communities
  `);
  const [row] = result.rows;
  return { org: row?.org ?? 0, communities: row?.communities ?? [] };
}
