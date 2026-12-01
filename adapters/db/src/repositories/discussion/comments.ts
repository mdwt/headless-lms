import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DbExecutor } from "../../client.js";
import type {
  Comment,
  CommentFlag,
  CommentFlagResolution,
  FlaggedComment,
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

export async function insertCommentFlag(
  db: DbExecutor,
  orgId: string,
  flag: CommentFlag,
): Promise<CommentFlag | null> {
  const [row] = await db
    .insert(commentFlags)
    .values({
      id: flag.id,
      orgId,
      commentId: flag.commentId,
      orgUserId: flag.orgUserId,
      reason: flag.reason,
      resolvedAt: flag.resolvedAt ? new Date(flag.resolvedAt) : null,
      resolution: flag.resolution,
      resolvedBy: flag.resolvedBy,
      createdAt: new Date(flag.createdAt),
    })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

export async function findCommentFlag(
  db: DbExecutor,
  orgId: string,
  commentId: string,
  orgUserId: string,
): Promise<CommentFlag | null> {
  const [row] = await db
    .select()
    .from(commentFlags)
    .where(
      and(
        eq(commentFlags.orgId, orgId),
        eq(commentFlags.commentId, commentId),
        eq(commentFlags.orgUserId, orgUserId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listOpenCommentFlagsForSpaces(
  db: DbExecutor,
  orgId: string,
  spaceIds: string[],
  limit: number,
): Promise<FlaggedComment[]> {
  if (spaceIds.length === 0) {
    return [];
  }
  const rows = await db
    .select({
      flag: commentFlags,
      comment: {
        id: comments.id,
        postId: posts.id,
        spaceId: posts.spaceId,
        body: comments.body,
        orgUserId: comments.orgUserId,
        status: comments.status,
      },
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
        sql`${commentFlags.id} in (
          select ranked.id from (
            select f.id, row_number() over (partition by p.space_id order by f.created_at, f.id) as rank
            from comment_flags f
            join comments c on c.org_id = f.org_id and c.id = f.comment_id
            join posts p on p.org_id = c.org_id and p.id = c.post_id
            where f.org_id = ${orgId} and ${inArray(sql`p.space_id`, spaceIds)} and f.resolved_at is null
          ) ranked
          where ranked.rank <= ${limit}
        )`,
      ),
    )
    .orderBy(asc(commentFlags.createdAt), asc(commentFlags.id));
  return rows.map((row) => ({ ...row.flag, comment: row.comment }));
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

export async function resolveCommentFlags(
  db: DbExecutor,
  orgId: string,
  commentId: string,
  resolved: {
    resolvedAt: Date;
    resolvedBy: string;
    resolution: CommentFlagResolution;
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
