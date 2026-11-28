import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  ne,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import { parseSort } from "@headless-lms/core/schemas";
import { contains, containsPattern } from "../contains.js";
import type { DbExecutor } from "../../client.js";
import type {
  CommentReactions,
  CommentCounts,
  CommentThreadsQuery,
} from "@headless-lms/core/discussion";
import type {
  Comment,
  CommentReport,
  ListCommentsQuery,
  Page,
  ReactionEmoji,
} from "@headless-lms/core/types";
import { commentFlags, commentReactions, comments, posts } from "../../schema/discussion.js";
import { insertedRow } from "../inserted-row.js";

type CommentRow = typeof comments.$inferSelect;

function toComment(row: CommentRow): Comment {
  return {
    id: row.id,
    orgId: row.orgId,
    activityId: row.activityId,
    postId: row.postId,
    communityId: row.communityId,
    parentId: row.parentId ?? null,
    orgUserId: row.orgUserId,
    body: row.body,
    status: row.status,
    removedBy: row.removedBy ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function insertComment(
  db: DbExecutor,
  orgId: string,
  comment: Comment,
): Promise<Comment> {
  const [row] = await db
    .insert(comments)
    .values({
      id: comment.id,
      orgId,
      activityId: comment.activityId,
      postId: comment.postId,
      communityId: comment.communityId,
      parentId: comment.parentId,
      orgUserId: comment.orgUserId,
      body: comment.body,
      status: comment.status,
      removedBy: comment.removedBy,
      createdAt: new Date(comment.createdAt),
      updatedAt: new Date(comment.updatedAt),
    })
    .returning();
  return toComment(row!);
}

export async function findComment(
  db: DbExecutor,
  orgId: string,
  id: string,
): Promise<Comment | null> {
  const [row] = await db
    .select()
    .from(comments)
    .where(and(eq(comments.orgId, orgId), eq(comments.id, id)))
    .limit(1);
  return row ? toComment(row) : null;
}

export async function commenterIds(
  db: DbExecutor,
  orgId: string,
  target: { postId: string } | { activityId: string },
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ orgUserId: comments.orgUserId })
    .from(comments)
    .where(
      and(
        eq(comments.orgId, orgId),
        "postId" in target
          ? eq(comments.postId, target.postId)
          : eq(comments.activityId, target.activityId),
        eq(comments.status, "published"),
      ),
    )
    .orderBy(asc(comments.orgUserId));
  return rows.map((row) => row.orgUserId);
}

export async function updateComment(
  db: DbExecutor,
  orgId: string,
  id: string,
  patch: Partial<Pick<Comment, "body" | "status" | "removedBy" | "updatedAt">>,
): Promise<Comment | null> {
  const [row] = await db
    .update(comments)
    .set({
      ...("body" in patch ? { body: patch.body } : {}),
      ...("status" in patch ? { status: patch.status } : {}),
      ...("removedBy" in patch ? { removedBy: patch.removedBy ?? null } : {}),
    })
    .where(and(eq(comments.orgId, orgId), eq(comments.id, id)))
    .returning();
  return row ? toComment(row) : null;
}

export function listCommentThreadsByActivity(
  db: DbExecutor,
  orgId: string,
  activityId: string,
  query: CommentThreadsQuery,
): Promise<Page<Comment>> {
  return commentThreads(db, orgId, eq(comments.activityId, activityId), query);
}

export async function countActivityComments(
  db: DbExecutor,
  orgId: string,
  activityId: string,
  reader: Pick<CommentThreadsQuery, "viewerId" | "seesHeld">,
): Promise<number> {
  const [{ total } = { total: 0 }] = await db
    .select({ total: sql<number>`cast(count(*) as int)` })
    .from(comments)
    .where(
      and(
        eq(comments.orgId, orgId),
        eq(comments.activityId, activityId),
        ne(comments.status, "removed"),
        reader.seesHeld
          ? undefined
          : or(eq(comments.status, "published"), eq(comments.orgUserId, reader.viewerId)),
      ),
    );
  return total;
}

export function listCommentThreadsByPost(
  db: DbExecutor,
  orgId: string,
  postId: string,
  query: CommentThreadsQuery,
): Promise<Page<Comment>> {
  return commentThreads(db, orgId, eq(comments.postId, postId), query);
}

async function commentThreads(
  db: DbExecutor,
  orgId: string,
  on: SQL,
  query: CommentThreadsQuery,
): Promise<Page<Comment>> {
  const rootReadable = query.seesHeld
    ? undefined
    : or(ne(comments.status, "pending"), eq(comments.orgUserId, query.viewerId));
  const replyReadable = query.seesHeld
    ? sql``
    : sql` and (rep.status = 'published' or rep.org_user_id = ${query.viewerId})`;
  const term = query.search?.trim();
  const where = and(
    eq(comments.orgId, orgId),
    on,
    isNull(comments.parentId),
    rootReadable,
    or(
      ne(comments.status, "removed"),
      sql`exists (
        select 1 from comments rep
        where rep.org_id = ${comments.orgId}
          and rep.parent_id = ${comments.id}
          and rep.status <> 'removed'${replyReadable}
      )`,
    ),
    term
      ? or(
          and(ne(comments.status, "removed"), contains(comments.body, term)),
          sql`exists (
            select 1 from comments rep
            where rep.org_id = ${comments.orgId}
              and rep.parent_id = ${comments.id}
              and rep.status <> 'removed'${replyReadable}
              and rep.body ilike ${containsPattern(term)} escape '\\'
          )`,
        )
      : undefined,
  );
  const order = query.sort === "-createdAt" ? desc : asc;
  const roots = await db
    .select()
    .from(comments)
    .where(where)
    .orderBy(order(comments.createdAt), order(comments.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  const [{ total } = { total: 0 }] = await db
    .select({ total: sql<number>`cast(count(*) as int)` })
    .from(comments)
    .where(where);
  const replies =
    roots.length === 0
      ? []
      : await db
          .select()
          .from(comments)
          .where(
            and(
              eq(comments.orgId, orgId),
              inArray(
                comments.parentId,
                roots.map((root) => root.id),
              ),
            ),
          )
          .orderBy(asc(comments.createdAt), asc(comments.id));
  return {
    rows: [...roots, ...replies].map(toComment),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function commentReactionsOf(
  db: DbExecutor,
  orgId: string,
  commentIds: string[],
  viewerId: string,
): Promise<Record<string, CommentReactions>> {
  if (commentIds.length === 0) {
    return {};
  }
  const rows = await db
    .select({
      commentId: commentReactions.commentId,
      emoji: commentReactions.emoji,
      count: sql<number>`cast(count(*) as int)`,
      mine: sql<boolean>`bool_or(${commentReactions.orgUserId} = ${viewerId})`,
    })
    .from(commentReactions)
    .where(and(eq(commentReactions.orgId, orgId), inArray(commentReactions.commentId, commentIds)))
    .groupBy(commentReactions.commentId, commentReactions.emoji);

  const byComment: Record<string, CommentReactions> = {};
  for (const row of rows) {
    const entry = (byComment[row.commentId] ??= { reactions: {} });
    entry.reactions[row.emoji] = row.count;
    if (row.mine) {
      entry.viewerReaction = row.emoji;
    }
  }
  return byComment;
}

export async function setCommentReaction(
  db: DbExecutor,
  orgId: string,
  commentId: string,
  orgUserId: string,
  emoji: ReactionEmoji | null,
): Promise<boolean> {
  if (emoji === null) {
    await db
      .delete(commentReactions)
      .where(
        and(
          eq(commentReactions.orgId, orgId),
          eq(commentReactions.commentId, commentId),
          eq(commentReactions.orgUserId, orgUserId),
        ),
      );
    return false;
  }
  const [row] = await db
    .insert(commentReactions)
    .values({ orgId, commentId, orgUserId, emoji })
    .onConflictDoUpdate({
      target: [commentReactions.orgId, commentReactions.commentId, commentReactions.orgUserId],
      set: { emoji },
    })
    .returning({ inserted: insertedRow });
  return row?.inserted === true;
}

export async function insertCommentReport(
  db: DbExecutor,
  orgId: string,
  report: CommentReport,
): Promise<CommentReport | null> {
  const [row] = await db
    .insert(commentFlags)
    .values({
      id: report.id,
      orgId,
      commentId: report.commentId,
      orgUserId: report.orgUserId,
      reason: report.reason,
      resolvedAt: report.resolvedAt ? new Date(report.resolvedAt) : null,
      resolution: report.resolution,
      resolvedBy: report.resolvedBy,
      createdAt: new Date(report.createdAt),
    })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

export async function findComments(
  db: DbExecutor,
  orgId: string,
  ids: string[],
): Promise<Comment[]> {
  if (ids.length === 0) {
    return [];
  }
  const rows = await db
    .select()
    .from(comments)
    .where(and(eq(comments.orgId, orgId), inArray(comments.id, ids)));
  return rows.map(toComment);
}

export async function flaggedCommentCounts(
  db: DbExecutor,
  orgId: string,
  spaceIds: string[],
): Promise<Record<string, number>> {
  if (spaceIds.length === 0) {
    return {};
  }
  const rows = await db
    .select({
      spaceId: posts.spaceId,
      total: sql<number>`cast(count(distinct ${commentFlags.commentId}) as int)`,
    })
    .from(commentFlags)
    .innerJoin(
      comments,
      and(eq(comments.orgId, commentFlags.orgId), eq(comments.id, commentFlags.commentId)),
    )
    .innerJoin(posts, and(eq(posts.orgId, comments.orgId), eq(posts.id, comments.postId)))
    .where(
      and(
        eq(commentFlags.orgId, orgId),
        inArray(posts.spaceId, spaceIds),
        isNull(commentFlags.resolvedAt),
      ),
    )
    .groupBy(posts.spaceId);
  return Object.fromEntries(rows.map((row) => [row.spaceId, row.total]));
}

export async function publishedCommentCounts(
  db: DbExecutor,
  orgId: string,
  postIds: string[],
): Promise<Record<string, number>> {
  if (postIds.length === 0) {
    return {};
  }
  const rows = await db
    .select({ postId: comments.postId, count: sql<number>`cast(count(*) as int)` })
    .from(comments)
    .where(
      and(
        eq(comments.orgId, orgId),
        inArray(comments.postId, postIds),
        eq(comments.status, "published"),
      ),
    )
    .groupBy(comments.postId);
  const byPost: Record<string, number> = {};
  for (const row of rows) {
    if (row.postId !== null) {
      byPost[row.postId] = row.count;
    }
  }
  return byPost;
}

export async function listOpenCommentReports(
  db: DbExecutor,
  orgId: string,
  commentIds: string[],
): Promise<CommentReport[]> {
  if (commentIds.length === 0) {
    return [];
  }
  const rows = await db
    .select()
    .from(commentFlags)
    .where(
      and(
        eq(commentFlags.orgId, orgId),
        inArray(commentFlags.commentId, commentIds),
        isNull(commentFlags.resolvedAt),
      ),
    )
    .orderBy(commentFlags.createdAt);
  return rows;
}

export async function resolveCommentReports(
  db: DbExecutor,
  orgId: string,
  commentId: string,
  resolved: {
    resolvedAt: Date;
    resolvedBy: string;
    resolution: "dismissed" | "removed";
  },
): Promise<void> {
  await db
    .update(commentFlags)
    .set({
      resolvedAt: resolved.resolvedAt,
      resolvedBy: resolved.resolvedBy,
      resolution: resolved.resolution,
    })
    .where(
      and(
        eq(commentFlags.orgId, orgId),
        eq(commentFlags.commentId, commentId),
        isNull(commentFlags.resolvedAt),
      ),
    );
}

export async function listComments(
  db: DbExecutor,
  orgId: string,
  query: ListCommentsQuery,
  activityTitles: Record<string, string>,
): Promise<Page<Comment>> {
  const scoped = Object.entries(activityTitles);
  if (scoped.length === 0) {
    return { rows: [], total: 0, page: query.page, pageSize: query.pageSize };
  }
  const scope = sql`jsonb_to_recordset(${JSON.stringify(
    scoped.map(([id, title]) => ({ activity_id: id, title })),
  )}::jsonb) as scope(activity_id text, title text)`;
  const inScope = sql`scope.activity_id = ${comments.activityId}`;
  const conditions: SQL[] = [eq(comments.orgId, orgId)];
  if (query.activityId) {
    conditions.push(eq(comments.activityId, query.activityId));
  }
  if (query.orgUserId) {
    conditions.push(eq(comments.orgUserId, query.orgUserId));
  }
  if (query.search) {
    conditions.push(contains(comments.body, query.search));
  }
  const hasOpenReport = openReportOn(comments.orgId, comments.id);
  if (query.status) {
    conditions.push(eq(comments.status, query.status));
  }
  if (query.reported !== undefined) {
    conditions.push(query.reported ? hasOpenReport : sql`not ${hasOpenReport}`);
  }
  const where = and(...conditions);

  const sortColumns = {
    createdAt: comments.createdAt,
    updatedAt: comments.updatedAt,
    status: comments.status,
    activityTitle: sql`scope.title`,
  } as const;
  const { field, direction } = parseSort(query.sort ?? "-createdAt");
  const order = direction === "desc" ? desc : asc;

  const rows = await db
    .select({ comment: comments })
    .from(comments)
    .innerJoin(scope, inScope)
    .where(where)
    .orderBy(order(sortColumns[field]), order(comments.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);

  const [{ total } = { total: 0 }] = await db
    .select({ total: sql<number>`cast(count(*) as int)` })
    .from(comments)
    .innerJoin(scope, inScope)
    .where(where);

  return {
    rows: rows.map((row) => toComment(row.comment)),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function commentCounts(
  db: DbExecutor,
  orgId: string,
  activityIds: string[],
): Promise<CommentCounts> {
  if (activityIds.length === 0) {
    return { pending: 0, published: 0, removed: 0, reported: 0 };
  }
  const hasOpenReport = openReportOn(comments.orgId, comments.id);
  const [counts] = await db
    .select({
      pending: sql<number>`cast(count(*) filter (where ${comments.status} = 'pending') as int)`,
      published: sql<number>`cast(count(*) filter (where ${comments.status} = 'published') as int)`,
      removed: sql<number>`cast(count(*) filter (where ${comments.status} = 'removed') as int)`,
      reported: sql<number>`cast(count(*) filter (where ${hasOpenReport}) as int)`,
    })
    .from(comments)
    .where(and(eq(comments.orgId, orgId), inArray(comments.activityId, activityIds)));
  return counts ?? { pending: 0, published: 0, removed: 0, reported: 0 };
}

function openReportOn(orgId: SQLWrapper, commentId: SQLWrapper): SQL {
  return sql`exists (
    select 1 from ${commentFlags} r
    where r.org_id = ${orgId}
      and r.comment_id = ${commentId}
      and r.resolved_at is null
  )`;
}
