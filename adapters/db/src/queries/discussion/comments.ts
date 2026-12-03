import { sql, type SQL } from "drizzle-orm";
import { CONTENT_SETTINGS_NAMESPACE } from "@headless-lms/core/content";
import type { FileUrls } from "@headless-lms/core/assets";
import {
  DEFAULT_SETTINGS,
  UNNAMED,
  type CommentsQueries,
  type CommentsScope,
} from "@headless-lms/core/discussion";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import { spaceSettingsDefaults } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  ActivityCommentsPage,
  CommentActivity,
  CommentModerationItem,
  CommentPost,
  CommentsPage,
  CommentsSort,
  CommentStatus,
  CommentThreadsQuery,
  CommentDetail,
  CommentListItem,
  ListCommentsQuery,
  MentionListItem,
  Page,
  ReactionCounts,
} from "@headless-lms/core/types";
import { contains } from "../../sql/contains.js";
import type { QueryDb } from "../db.js";
import { grantOpensLesson } from "../lessons.js";
import {
  personBadge,
  personCtes,
  personNameMatches,
  type PersonBadgeRecord,
} from "../organizations/sql.js";
import { toDate } from "../../sql/values.js";
import { pageBounds, pagedSelect, toPage, type Counted } from "../page.js";
import { toAuthor, toFlag, type FlagRecord } from "./badge.js";
import { covers, viewerStanding } from "../access.js";
import { postVisible } from "./post-visible.js";
import { translateDbErrors } from "../../sql/pg-errors.js";

export interface CommentsQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
}

type CommentRecord = {
  id: string;
  parent_id: string | null;
  status: CommentStatus;
  body: string | null;
  activity: CommentActivity | null;
  post: CommentPost | null;
  author: PersonBadgeRecord | null;
  remover: PersonBadgeRecord | null;
  reactions: ReactionCounts;
  viewer_reaction: string | null;
  mentions: MentionListItem[];
  edited_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type ThreadRecord = Counted & CommentRecord;

type ActivityThreadRecord = ThreadRecord & {
  config_enabled: boolean;
  config_threaded: boolean;
  config_require_review: boolean;
  config_reactions: boolean;
};

type ModerationRecord = Counted &
  CommentRecord & {
    author_email: string | null;
    body: string;
    flags: FlagRecord[];
    count_pending: number;
    count_published: number;
    count_removed: number;
    count_flagged: number;
  };

function lessonSide(scope: CommentsScope) {
  const courseId = sql`a.course_id`;
  const rule = sql`coalesce(a.settings ->> 'comments', 'inherit')`;
  const setting = (key: keyof typeof DEFAULT_SETTINGS) =>
    sql`coalesce((cs.value -> 'comments' ->> ${sql.raw(`'${key}'`)})::boolean, ${DEFAULT_SETTINGS[key]})`;
  return {
    joins: sql`
      join courses co on co.org_id = a.org_id and co.id = a.course_id
      left join settings cs
        on cs.org_id = co.org_id and cs.namespace = ${CONTENT_SETTINGS_NAMESPACE} and cs.scope_id = co.id`,
    opens: sql`(
      ${covers(scope.courses.reads, courseId)}
      or ${grantOpensLesson(sql`${scope.orgId}`, sql`${scope.viewerId}`, sql`co`, sql`a`)}
    )`,
    moderates: covers(scope.courses.moderates, courseId),
    enabled: sql`(${setting("enabled")} and ${rule} <> 'never')`,
    threaded: setting("threaded"),
    requireReview: setting("requireReview"),
    reactions: setting("reactions"),
  };
}

function postSide(scope: CommentsScope) {
  const standing = viewerStanding(scope);
  return {
    visible: postVisible(standing, sql`p`),
    moderates: standing.at(sql`p.community_id`).moderates,
    reactions: sql`coalesce(
      p.reactions_enabled,
      (sp.settings ->> 'reactions')::boolean,
      ${spaceSettingsDefaults.reactions}
    )`,
  };
}

function located(scope: CommentsScope, where: SQL): SQL {
  const lesson = lessonSide(scope);
  const post = postSide(scope);
  return sql`
    select c.org_id, c.id, c.parent_id, c.org_user_id, c.body, c.status, c.removed_by, c.edited_at,
      c.created_at, c.updated_at, c.activity_id, c.post_id,
      a.course_id, co.title as course_title,
      case
        when c.activity_id is null then null
        when jsonb_typeof(a.settings -> 'title') = 'string' then a.settings ->> 'title'
        else ''
      end as activity_title,
      p.title as post_title, p.space_id, p.community_id,
      coalesce(a.course_id, p.community_id) as item_id,
      case when c.activity_id is not null then ${lesson.moderates} else ${post.moderates} end
        as moderates,
      case when c.activity_id is not null then ${lesson.enabled} else true end as enabled,
      case when c.activity_id is not null then ${lesson.reactions} else ${post.reactions} end
        as reactions_on
    from comments c
    left join (
      activities a ${lesson.joins}
    ) on a.org_id = c.org_id and a.id = c.activity_id
    left join posts p on p.org_id = c.org_id and p.id = c.post_id
    left join spaces sp on sp.org_id = p.org_id and sp.id = p.space_id
    where c.org_id = ${scope.orgId}
      and (
        (c.activity_id is not null and ${lesson.opens})
        or (c.post_id is not null and ${post.visible})
      )
      and ${where}
  `;
}

function readable(scope: CommentsScope, comment: SQL): SQL {
  return sql`(
    ${comment}.status <> 'pending'
    or ${comment}.org_user_id = ${scope.viewerId}
    or ${comment}.moderates
  )`;
}

function shaped(ports: CommentsQueryPorts, scope: CommentsScope, moderation = false) {
  const defaults = ports.roles.defaults;
  const orgId = sql`${scope.orgId}`;
  const badgeOf = (orgUserId: SQL) => personBadge(defaults, orgId, orgUserId, sql`l.item_id`);
  return {
    columns: sql`
      l.id, l.parent_id, l.status, l.edited_at, l.created_at, l.updated_at,
      ${moderation ? sql`l.body` : sql`case when l.status <> 'removed' then l.body end`} as body,
      case when l.activity_id is not null then jsonb_build_object(
        'id', l.activity_id, 'title', l.activity_title,
        'courseId', l.course_id, 'courseTitle', l.course_title
      ) end as activity,
      case when l.post_id is not null then jsonb_build_object(
        'id', l.post_id, 'title', l.post_title,
        'spaceId', l.space_id, 'communityId', l.community_id
      ) end as post,
      case when author.id is not null then to_jsonb(author) end as author,
      ${moderation ? sql`writer.email as author_email,` : sql``}
      case when remover.id is not null then to_jsonb(remover) end as remover,
      coalesce(reacted.counts, '{}'::jsonb) as reactions,
      reacted.viewer as viewer_reaction,
      coalesce(mentioned.people, '[]'::jsonb) as mentions
      ${moderation ? sql`, coalesce(flagged.open, '[]'::jsonb) as flags` : sql``}`,
    joins: sql`
      left join lateral ${badgeOf(sql`l.org_user_id`)} author on true
      left join person writer on writer.id = l.org_user_id
      left join lateral ${badgeOf(sql`l.removed_by`)} remover on true
      left join lateral (
        select jsonb_object_agg(tally.emoji, tally.total) as counts,
          max(tally.emoji) filter (where tally.mine) as viewer
        from (
          select cr.emoji, count(*)::int as total,
            bool_or(cr.org_user_id = ${scope.viewerId}) as mine
          from comment_reactions cr
          where cr.org_id = l.org_id and cr.comment_id = l.id
          group by cr.emoji
        ) tally
      ) reacted on l.reactions_on and l.status <> 'removed'
      left join lateral (
        select jsonb_agg(
          jsonb_build_object(
            'orgUserId', m.org_user_id,
            'name', coalesce(named.display_name, ${UNNAMED})
          )
          order by m.created_at, m.org_user_id
        ) as people
        from mentions m
        join lateral ${personBadge(defaults, orgId, sql`m.org_user_id`, sql`null`)} named on true
        where m.org_id = l.org_id and m.item_type = 'comment' and m.item_id = l.id
      ) mentioned on ${moderation ? sql`true` : sql`l.status <> 'removed'`}
      ${
        moderation
          ? sql`left join lateral (
        select jsonb_agg(
          jsonb_build_object(
            'id', f.id, 'reason', f.reason, 'createdAt', f.created_at,
            'reporter', to_jsonb(reporter)
          )
          order by f.created_at, f.id
        ) as open
        from comment_flags f
        join lateral ${badgeOf(sql`f.org_user_id`)} reporter on true
        where f.org_id = l.org_id and f.comment_id = l.id and f.resolved_at is null
      ) flagged on true`
          : sql``
      }`,
  };
}

function toComment(ports: CommentsQueryPorts, orgId: string, row: CommentRecord): CommentListItem {
  return {
    id: row.id,
    parentId: row.parent_id,
    activity: row.activity,
    post: row.post,
    author: row.author ? toAuthor(orgId, row.author, ports.fileUrls) : null,
    body: row.body,
    status: row.status,
    removedBy: row.remover ? toAuthor(orgId, row.remover, ports.fileUrls) : null,
    reactions: row.reactions,
    viewerReaction: row.viewer_reaction,
    mentions: row.mentions,
    editedAt: toDate(row.edited_at),
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

function toModerationItem(
  ports: CommentsQueryPorts,
  orgId: string,
  row: ModerationRecord,
): CommentModerationItem {
  return {
    ...toComment(ports, orgId, row),
    authorEmail: row.author_email,
    body: row.body,
    flags: row.flags.map((flag) => toFlag(orgId, flag, ports.fileUrls)),
  };
}

function threads(
  ports: CommentsQueryPorts,
  scope: CommentsScope,
  query: CommentThreadsQuery,
  place: SQL,
  on: SQL,
): SQL {
  const { columns, joins } = shaped(ports, scope);
  return sql`
    with ${personCtes(scope.orgId)},
    place as (${place}),
    located as (${located(scope, on)}),
    readable as (
      select l.* from located l where l.enabled and ${readable(scope, sql`l`)}
    ),
    root as (
      select r.id, r.created_at
      from readable r
      where r.parent_id is null
        and (
          r.status <> 'removed'
          or exists (
            select 1 from readable reply
            where reply.parent_id = r.id and reply.status <> 'removed'
          )
        )
    ),
    paged as (
      select root.id,
        (row_number() over (order by root.created_at, root.id))::int as ordinal
      from root
      order by ordinal
      ${pageBounds(query)}
    ),
    served as (
      select r.*, paged.ordinal
      from paged
      join readable r
        on r.id = paged.id or (r.parent_id = paged.id and r.status <> 'removed')
    )
    select place.*, counted.total, l.ordinal as position, ${columns}
    from place
    cross join (select count(*)::int as total from root) counted
    left join served l on true
    ${joins}
    order by l.ordinal, (l.parent_id is not null), l.created_at, l.id
  `;
}

async function listActivityComments(
  db: QueryDb,
  ports: CommentsQueryPorts,
  activityId: string,
  query: CommentThreadsQuery,
  scope: CommentsScope,
): Promise<ActivityCommentsPage> {
  const lesson = lessonSide(scope);
  const place = sql`
    select ${lesson.enabled} as config_enabled, ${lesson.threaded} as config_threaded,
      ${lesson.requireReview} as config_require_review, ${lesson.reactions} as config_reactions
    from activities a ${lesson.joins}
    where a.org_id = ${scope.orgId} and a.id = ${activityId} and ${lesson.opens}
  `;
  const result = await db.execute<ActivityThreadRecord>(
    threads(ports, scope, query, place, sql`c.activity_id = ${activityId}`),
  );
  const [first] = result.rows;
  if (!first) {
    throw new NotFoundError("Activity", activityId);
  }
  return {
    ...toPage(result.rows, query, (row) => toComment(ports, scope.orgId, row)),
    config: {
      enabled: first.config_enabled,
      threaded: first.config_threaded,
      requireReview: first.config_require_review,
      reactions: first.config_reactions,
    },
  };
}

async function listPostComments(
  db: QueryDb,
  ports: CommentsQueryPorts,
  postId: string,
  query: CommentThreadsQuery,
  scope: CommentsScope,
): Promise<Page<CommentListItem>> {
  const place = sql`
    select p.id as place_id
    from posts p
    where p.org_id = ${scope.orgId} and p.id = ${postId} and ${postSide(scope).visible}
  `;
  const result = await db.execute<ThreadRecord>(
    threads(ports, scope, query, place, sql`c.post_id = ${postId}`),
  );
  if (result.rows.length === 0) {
    throw new NotFoundError("Post", postId);
  }
  return toPage(result.rows, query, (row) => toComment(ports, scope.orgId, row));
}

function orderOf(sort: CommentsSort | undefined): SQL {
  const key = sort ?? "-createdAt";
  const direction = key.startsWith("-") ? sql`desc` : sql`asc`;
  switch (key.replace(/^-/, "")) {
    case "updatedAt":
      return sql`m.updated_at ${direction}`;
    case "status":
      return sql`m.status ${direction}`;
    case "title":
      return sql`lower(coalesce(m.activity_title, m.post_title)) ${direction}`;
    default:
      return sql`m.created_at ${direction}`;
  }
}

async function listComments(
  db: QueryDb,
  ports: CommentsQueryPorts,
  query: ListCommentsQuery,
  scope: CommentsScope,
): Promise<CommentsPage> {
  const { columns, joins } = shaped(ports, scope, true);
  const within: SQL[] = [sql`l.moderates`];
  const search = query.search?.trim();
  if (query.courseId) {
    within.push(sql`l.course_id = ${query.courseId}`);
  }
  if (query.communityId) {
    within.push(sql`l.community_id = ${query.communityId}`);
  }
  if (query.activityId) {
    within.push(sql`l.activity_id = ${query.activityId}`);
  }
  if (query.orgUserId) {
    within.push(sql`l.org_user_id = ${query.orgUserId}`);
  }
  if (search) {
    within.push(sql`(
      ${contains(sql`l.body`, search)}
      or exists (
        select 1 from person author_match
        where author_match.id = l.org_user_id and ${personNameMatches(sql`author_match`, search)}
      )
    )`);
  }
  const kept: SQL[] = [];
  if (query.status) {
    kept.push(sql`s.status = ${query.status}`);
  }
  if (query.flagged !== undefined) {
    kept.push(query.flagged ? sql`s.flagged` : sql`not s.flagged`);
  }
  const tally = (name: string) => sql`(select t.${sql.raw(name)} from tally t)`;
  const result = await db.execute<ModerationRecord>(sql`
    with ${personCtes(scope.orgId)},
    located as (${located(scope, sql`true`)}),
    scoped as (
      select l.*,
        exists (
          select 1 from comment_flags f
          where f.org_id = l.org_id and f.comment_id = l.id and f.resolved_at is null
        ) as flagged
      from located l
      where ${sql.join(within, sql` and `)}
    ),
    tally as (
      select (count(*) filter (where s.status = 'pending'))::int as count_pending,
        (count(*) filter (where s.status = 'published'))::int as count_published,
        (count(*) filter (where s.status = 'removed'))::int as count_removed,
        (count(*) filter (where s.flagged))::int as count_flagged
      from scoped s
    ),
    ${
      kept.length > 0
        ? sql`matched as (
      select s.* from scoped s
      where ${sql.join(kept, sql` and `)}
    ),`
        : sql``
    }
    ${pagedSelect({
      from: kept.length > 0 ? sql`matched` : sql`scoped`,
      orderBy: sql`${orderOf(query.sort)}, m.id`,
      request: query,
      counted: {
        count_pending: tally("count_pending"),
        count_published: tally("count_published"),
        count_removed: tally("count_removed"),
        count_flagged: tally("count_flagged"),
      },
      columns,
      joins: sql`left join ${kept.length > 0 ? sql`matched` : sql`scoped`} l on l.id = paged.id
        ${joins}`,
    })}
  `);
  const [first] = result.rows;
  return {
    ...toPage(result.rows, query, (row) => toModerationItem(ports, scope.orgId, row)),
    counts: {
      pending: first?.count_pending ?? 0,
      published: first?.count_published ?? 0,
      removed: first?.count_removed ?? 0,
      flagged: first?.count_flagged ?? 0,
    },
  };
}

async function getComment(
  db: QueryDb,
  ports: CommentsQueryPorts,
  commentId: string,
  scope: CommentsScope,
): Promise<CommentDetail> {
  const { columns, joins } = shaped(ports, scope);
  const result = await db.execute<CommentRecord>(sql`
    with ${personCtes(scope.orgId)},
    located as (${located(scope, sql`c.id = ${commentId}`)})
    select ${columns}
    from located l
    ${joins}
    where ${readable(scope, sql`l`)}
      and (l.enabled or l.org_user_id = ${scope.viewerId} or l.moderates)
  `);
  const [row] = result.rows;
  if (!row) {
    throw new NotFoundError("Comment", commentId);
  }
  return toComment(ports, scope.orgId, row);
}

export class DrizzleCommentsQueries implements CommentsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: CommentsQueryPorts,
  ) {}

  listActivityComments(
    activityId: string,
    query: CommentThreadsQuery,
    scope: CommentsScope,
  ): Promise<ActivityCommentsPage> {
    return listActivityComments(this.db, this.ports, activityId, query, scope);
  }

  listPostComments(
    postId: string,
    query: CommentThreadsQuery,
    scope: CommentsScope,
  ): Promise<Page<CommentListItem>> {
    return listPostComments(this.db, this.ports, postId, query, scope);
  }

  listComments(query: ListCommentsQuery, scope: CommentsScope): Promise<CommentsPage> {
    return listComments(this.db, this.ports, query, scope);
  }

  getComment(commentId: string, scope: CommentsScope): Promise<CommentDetail> {
    return getComment(this.db, this.ports, commentId, scope);
  }
}

translateDbErrors(DrizzleCommentsQueries);
