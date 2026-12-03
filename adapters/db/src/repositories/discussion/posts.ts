import { and, asc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import type { DbExecutor } from "../../client.js";
import type { PostGuard, PostPatch, PublishedPost } from "@headless-lms/core/discussion";
import type {
  AssetUse,
  Logger,
  Post,
  PostFlag,
  PostFlagResolution,
  PostStatus,
  ReactionEmoji,
} from "@headless-lms/core/types";
import {
  comments,
  mentions,
  postFlags,
  postBookmarks,
  postReactions,
  posts,
  subscriptions,
} from "../../schema/discussion.js";
import { insertedRow } from "../inserted-row.js";

type PostRow = typeof posts.$inferSelect;
type FlagRow = typeof postFlags.$inferSelect;

function toPost(row: PostRow): Post {
  return {
    orgId: row.orgId,
    id: row.id,
    communityId: row.communityId,
    spaceId: row.spaceId,
    orgUserId: row.orgUserId,
    topicId: row.topicId,
    title: row.title,
    body: row.body,
    extra: row.extra,
    coverAssetId: row.coverAssetId,
    status: row.status,
    scheduledAt: row.scheduledAt,
    publishedAt: row.publishedAt,
    removedBy: row.removedBy,
    pinned: row.pinned,
    commentsClosed: row.commentsClosed,
    reactionsEnabled: row.reactionsEnabled,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toFlag(row: FlagRow): PostFlag {
  return {
    orgId: row.orgId,
    id: row.id,
    postId: row.postId,
    orgUserId: row.orgUserId,
    reason: row.reason,
    resolvedAt: row.resolvedAt,
    resolution: row.resolution,
    resolvedBy: row.resolvedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function insertPost(
  db: DbExecutor,
  logger: Logger,
  orgId: string,
  post: Post,
): Promise<Post> {
  const [row] = await db
    .insert(posts)
    .values({
      orgId,
      id: post.id,
      communityId: post.communityId,
      spaceId: post.spaceId,
      orgUserId: post.orgUserId,
      topicId: post.topicId,
      title: post.title,
      body: post.body,
      extra: post.extra,
      coverAssetId: post.coverAssetId,
      status: post.status,
      scheduledAt: post.scheduledAt,
      publishedAt: post.publishedAt,
      removedBy: post.removedBy,
      pinned: post.pinned,
      commentsClosed: post.commentsClosed,
      reactionsEnabled: post.reactionsEnabled,
      createdAt: post.createdAt,
      updatedAt: post.updatedAt,
    })
    .returning();
  logger.debug("post inserted", { orgId, postId: post.id });
  return toPost(row!);
}

export async function updatePost(
  db: DbExecutor,
  orgId: string,
  id: string,
  patch: PostPatch,
): Promise<Post | null> {
  const [row] = await db
    .update(posts)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(posts.orgId, orgId), eq(posts.id, id)))
    .returning();
  return row ? toPost(row) : null;
}

export async function updatePostIf(
  db: DbExecutor,
  orgId: string,
  id: string,
  guard: PostGuard,
  patch: PostPatch,
): Promise<Post | null> {
  const [row] = await db
    .update(posts)
    .set({ ...patch, updatedAt: new Date() })
    .where(
      and(
        eq(posts.orgId, orgId),
        eq(posts.id, id),
        eq(posts.status, guard.status),
        guard.scheduledAt === undefined ? undefined : eq(posts.scheduledAt, guard.scheduledAt),
        guard.dueBy === undefined ? undefined : lte(posts.scheduledAt, guard.dueBy),
        guard.pinned === undefined ? undefined : eq(posts.pinned, guard.pinned),
        guard.commentsClosed === undefined
          ? undefined
          : guard.commentsClosed === null
            ? isNull(posts.commentsClosed)
            : eq(posts.commentsClosed, guard.commentsClosed),
        guard.reactionsEnabled === undefined
          ? undefined
          : guard.reactionsEnabled === null
            ? isNull(posts.reactionsEnabled)
            : eq(posts.reactionsEnabled, guard.reactionsEnabled),
      ),
    )
    .returning();
  return row ? toPost(row) : null;
}

export async function deletePost(
  db: DbExecutor,
  orgId: string,
  id: string,
  statuses: readonly PostStatus[],
): Promise<boolean> {
  const deleted = await db
    .delete(posts)
    .where(and(eq(posts.orgId, orgId), eq(posts.id, id), inArray(posts.status, [...statuses])))
    .returning({ id: posts.id });
  if (deleted.length === 0) {
    return false;
  }
  await db
    .delete(mentions)
    .where(and(eq(mentions.orgId, orgId), eq(mentions.itemType, "post"), eq(mentions.itemId, id)));
  await db
    .delete(subscriptions)
    .where(
      and(
        eq(subscriptions.orgId, orgId),
        eq(subscriptions.itemType, "post"),
        eq(subscriptions.itemId, id),
      ),
    );
  return true;
}

export async function findPost(db: DbExecutor, orgId: string, id: string): Promise<Post | null> {
  const [row] = await db
    .select()
    .from(posts)
    .where(and(eq(posts.orgId, orgId), eq(posts.id, id)))
    .limit(1);
  return row ? toPost(row) : null;
}

export async function findPosts(db: DbExecutor, orgId: string, ids: string[]): Promise<Post[]> {
  if (ids.length === 0) {
    return [];
  }
  const rows = await db
    .select()
    .from(posts)
    .where(and(eq(posts.orgId, orgId), inArray(posts.id, ids)));
  return rows.map(toPost);
}

export async function publishedPostsBetween(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  from: Date,
  to: Date,
): Promise<PublishedPost[]> {
  const rows = await db
    .select({
      postId: posts.id,
      spaceId: posts.spaceId,
      title: posts.title,
      orgUserId: posts.orgUserId,
      commentCount: sql<number>`(select count(*)::int from ${comments} where ${comments.orgId} = ${posts.orgId} and ${comments.postId} = ${posts.id} and ${comments.status} = 'published')`,
    })
    .from(posts)
    .where(
      and(
        eq(posts.orgId, orgId),
        eq(posts.communityId, communityId),
        eq(posts.status, "published"),
        gt(posts.publishedAt, from),
        lte(posts.publishedAt, to),
      ),
    )
    .orderBy(asc(posts.publishedAt), asc(posts.id));
  return rows.map((row) => ({ ...row, commentCount: Number(row.commentCount) }));
}

export async function setPostReaction(
  db: DbExecutor,
  orgId: string,
  postId: string,
  orgUserId: string,
  emoji: ReactionEmoji | null,
): Promise<boolean> {
  if (emoji === null) {
    await db
      .delete(postReactions)
      .where(
        and(
          eq(postReactions.orgId, orgId),
          eq(postReactions.postId, postId),
          eq(postReactions.orgUserId, orgUserId),
        ),
      );
    return false;
  }
  const [row] = await db
    .insert(postReactions)
    .values({ orgId, postId, orgUserId, emoji })
    .onConflictDoUpdate({
      target: [postReactions.orgId, postReactions.postId, postReactions.orgUserId],
      set: { emoji },
    })
    .returning({ inserted: insertedRow });
  return row?.inserted === true;
}

export async function bookmarkPost(
  db: DbExecutor,
  orgId: string,
  postId: string,
  orgUserId: string,
): Promise<void> {
  await db.insert(postBookmarks).values({ orgId, postId, orgUserId }).onConflictDoNothing();
}

export async function unbookmarkPost(
  db: DbExecutor,
  orgId: string,
  postId: string,
  orgUserId: string,
): Promise<void> {
  await db
    .delete(postBookmarks)
    .where(
      and(
        eq(postBookmarks.orgId, orgId),
        eq(postBookmarks.postId, postId),
        eq(postBookmarks.orgUserId, orgUserId),
      ),
    );
}

export async function insertPostFlag(
  db: DbExecutor,
  orgId: string,
  flag: PostFlag,
): Promise<PostFlag | null> {
  const [row] = await db
    .insert(postFlags)
    .values({
      orgId,
      id: flag.id,
      postId: flag.postId,
      orgUserId: flag.orgUserId,
      reason: flag.reason,
      resolvedAt: flag.resolvedAt,
      resolution: flag.resolution,
      resolvedBy: flag.resolvedBy,
      createdAt: flag.createdAt,
      updatedAt: flag.updatedAt,
    })
    .onConflictDoNothing()
    .returning();
  return row ? toFlag(row) : null;
}

export async function findOpenPostFlag(
  db: DbExecutor,
  orgId: string,
  postId: string,
  orgUserId: string,
): Promise<PostFlag | null> {
  const [row] = await db
    .select()
    .from(postFlags)
    .where(
      and(
        eq(postFlags.orgId, orgId),
        eq(postFlags.postId, postId),
        eq(postFlags.orgUserId, orgUserId),
        isNull(postFlags.resolvedAt),
      ),
    )
    .limit(1);
  return row ? toFlag(row) : null;
}

export async function resolvePostFlags(
  db: DbExecutor,
  orgId: string,
  postId: string,
  resolved: { resolvedAt: Date; resolvedBy: string; resolution: PostFlagResolution },
): Promise<number> {
  const rows = await db
    .update(postFlags)
    .set({
      resolvedAt: resolved.resolvedAt,
      resolvedBy: resolved.resolvedBy,
      resolution: resolved.resolution,
    })
    .where(
      and(eq(postFlags.orgId, orgId), eq(postFlags.postId, postId), isNull(postFlags.resolvedAt)),
    )
    .returning({ id: postFlags.id });
  return rows.length;
}

export async function topicsInUse(
  db: DbExecutor,
  orgId: string,
  spaceId: string,
  topicIds: string[],
): Promise<string[]> {
  if (topicIds.length === 0) {
    return [];
  }
  const rows = await db
    .selectDistinct({ topicId: posts.topicId })
    .from(posts)
    .where(
      and(eq(posts.orgId, orgId), eq(posts.spaceId, spaceId), inArray(posts.topicId, topicIds)),
    );
  return rows.flatMap((row) => (row.topicId ? [row.topicId] : []));
}

export async function assetsInUse(
  db: DbExecutor,
  orgId: string,
  assetIds: string[],
): Promise<string[]> {
  if (assetIds.length === 0) {
    return [];
  }
  const result = await db.execute<{ asset_id: string }>(sql`
    with ids as (select unnest(${sql.param(assetIds)}::text[]) as id)
    select p.cover_asset_id as asset_id from posts p
    join ids on ids.id = p.cover_asset_id
    where p.org_id = ${orgId}
    union
    select ids.id from posts p
    join ids on strpos(p.body, ids.id) > 0
      and ids.id = any(regexp_split_to_array(p.body, '[^A-Za-z0-9_]+'))
    where p.org_id = ${orgId}
    union
    select a.asset_id from message_attachments a
    join ids on ids.id = a.asset_id
    where a.org_id = ${orgId}
  `);
  return result.rows.map((row) => row.asset_id);
}

export async function assetUses(
  db: DbExecutor,
  orgId: string,
  assetId: string,
): Promise<AssetUse[]> {
  const result = await db.execute<{
    kind: AssetUse["kind"];
    id: string | null;
    title: string | null;
    parent_id: string | null;
  }>(sql`
    select kind, id, title, parent_id from (
      select 1 as seq, 'cover' as kind, p.id, p.title, p.community_id as parent_id
        from posts p
        where p.org_id = ${orgId} and p.cover_asset_id = ${assetId}
      union all
      select 2, 'body', p.id, p.title, p.community_id
        from posts p
        where p.org_id = ${orgId}
          and strpos(p.body, ${assetId}) > 0
          and ${assetId} = any(regexp_split_to_array(p.body, '[^A-Za-z0-9_]+'))
      union all
      select distinct 3, 'attachment', null, null, null
        from message_attachments a
        where a.org_id = ${orgId} and a.asset_id = ${assetId}
    ) uses
    order by seq, title, id
  `);
  return result.rows.map((row) => ({
    kind: row.kind,
    item:
      row.id === null
        ? null
        : { type: "post" as const, id: row.id, title: row.title ?? "", parentId: row.parent_id },
  }));
}
