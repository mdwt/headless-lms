import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import type { DbExecutor } from "../../client.js";
import type {
  Comment,
  CommentFlag,
  CommentFlagResolution,
  ReactionEmoji,
} from "@headless-lms/core/types";
import { commentFlags, commentReactions, comments } from "../../schema/discussion.js";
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
    editedAt: row.editedAt ?? null,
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
      editedAt: comment.editedAt,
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
        isNotNull(comments.orgUserId),
      ),
    )
    .orderBy(asc(comments.orgUserId));
  return rows.flatMap((row) => (row.orgUserId ? [row.orgUserId] : []));
}

export async function updateComment(
  db: DbExecutor,
  orgId: string,
  id: string,
  patch: Partial<Pick<Comment, "body" | "status" | "removedBy" | "editedAt" | "updatedAt">>,
  status?: Comment["status"],
): Promise<Comment | null> {
  const [row] = await db
    .update(comments)
    .set({
      ...("body" in patch ? { body: patch.body } : {}),
      ...("status" in patch ? { status: patch.status } : {}),
      ...("removedBy" in patch ? { removedBy: patch.removedBy ?? null } : {}),
      ...("editedAt" in patch ? { editedAt: patch.editedAt ?? null } : {}),
    })
    .where(
      and(
        eq(comments.orgId, orgId),
        eq(comments.id, id),
        status === undefined ? undefined : eq(comments.status, status),
      ),
    )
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

export async function findOpenCommentFlag(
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
        isNull(commentFlags.resolvedAt),
      ),
    )
    .limit(1);
  return row ?? null;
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
): Promise<number> {
  const rows = await db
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
    )
    .returning({ id: commentFlags.id });
  return rows.length;
}
