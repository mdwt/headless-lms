import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { DbExecutor } from "../../client.js";
import type {
  BookmarkQuery,
  FeedQuery,
  PageQuery,
  PostGuard,
  PostReactions,
  PostPatch,
  PublishedPost,
} from "@headless-lms/core/discussion";
import type {
  Logger,
  Page,
  Post,
  PostFlag,
  PostFlagResolution,
  ReactionEmoji,
} from "@headless-lms/core/types";
import {
  comments,
  messageAttachments,
  postFlags,
  postBookmarks,
  postReactions,
  posts,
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
      ),
    )
    .returning();
  return row ? toPost(row) : null;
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

export async function listPublishedPosts(
  db: DbExecutor,
  orgId: string,
  spaceIds: string[],
  query: FeedQuery,
): Promise<Page<Post>> {
  if (spaceIds.length === 0) {
    return { rows: [], total: 0, page: query.page, pageSize: query.pageSize };
  }
  const where = and(
    eq(posts.orgId, orgId),
    inArray(posts.spaceId, spaceIds),
    eq(posts.status, "published"),
    query.topicId ? eq(posts.topicId, query.topicId) : undefined,
  );
  const rows = await db
    .select()
    .from(posts)
    .where(where)
    .orderBy(desc(posts.pinned), desc(posts.publishedAt), desc(posts.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  const [{ total } = { total: 0 }] = await db
    .select({ total: sql<number>`cast(count(*) as int)` })
    .from(posts)
    .where(where);
  return { rows: rows.map(toPost), total, page: query.page, pageSize: query.pageSize };
}

export async function listPostsByAuthor(
  db: DbExecutor,
  orgId: string,
  orgUserId: string,
  spaceIds: string[],
  query: PageQuery,
): Promise<Page<Post>> {
  if (spaceIds.length === 0) {
    return { rows: [], total: 0, page: query.page, pageSize: query.pageSize };
  }
  const where = and(
    eq(posts.orgId, orgId),
    eq(posts.orgUserId, orgUserId),
    inArray(posts.spaceId, spaceIds),
  );
  const rows = await db
    .select()
    .from(posts)
    .where(where)
    .orderBy(desc(posts.createdAt), desc(posts.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  const [{ total } = { total: 0 }] = await db
    .select({ total: sql<number>`cast(count(*) as int)` })
    .from(posts)
    .where(where);
  return { rows: rows.map(toPost), total, page: query.page, pageSize: query.pageSize };
}

export async function listBookmarkedPosts(
  db: DbExecutor,
  orgId: string,
  orgUserId: string,
  spaceIds: string[],
  query: BookmarkQuery,
): Promise<Page<Post>> {
  if (spaceIds.length === 0) {
    return { rows: [], total: 0, page: query.page, pageSize: query.pageSize };
  }
  const where = and(
    eq(postBookmarks.orgId, orgId),
    eq(postBookmarks.orgUserId, orgUserId),
    inArray(posts.spaceId, spaceIds),
    or(eq(posts.orgUserId, orgUserId), inArray(posts.status, query.visibleStatuses)),
  );
  const rows = await db
    .select({ post: posts })
    .from(postBookmarks)
    .innerJoin(posts, and(eq(posts.orgId, postBookmarks.orgId), eq(posts.id, postBookmarks.postId)))
    .where(where)
    .orderBy(desc(postBookmarks.createdAt), desc(posts.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  const [{ total } = { total: 0 }] = await db
    .select({ total: sql<number>`cast(count(*) as int)` })
    .from(postBookmarks)
    .innerJoin(posts, and(eq(posts.orgId, postBookmarks.orgId), eq(posts.id, postBookmarks.postId)))
    .where(where);
  return {
    rows: rows.map((row) => toPost(row.post)),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function listPendingPosts(
  db: DbExecutor,
  orgId: string,
  spaceIds: string[],
  limit: number,
): Promise<Post[]> {
  if (spaceIds.length === 0) {
    return [];
  }
  const rows = await db
    .select()
    .from(posts)
    .where(
      and(
        eq(posts.orgId, orgId),
        sql`${posts.id} in (
          select ranked.id from (
            select p.id, row_number() over (partition by p.space_id order by p.created_at, p.id) as rank
            from posts p
            where p.org_id = ${orgId} and ${inArray(sql`p.space_id`, spaceIds)} and p.status = 'pending'
          ) ranked
          where ranked.rank <= ${limit}
        )`,
      ),
    )
    .orderBy(asc(posts.createdAt), asc(posts.id));
  return rows.map(toPost);
}

export async function pendingPostCounts(
  db: DbExecutor,
  orgId: string,
  spaceIds: string[],
): Promise<Record<string, number>> {
  if (spaceIds.length === 0) {
    return {};
  }
  const rows = await db
    .select({ spaceId: posts.spaceId, total: sql<number>`cast(count(*) as int)` })
    .from(posts)
    .where(
      and(eq(posts.orgId, orgId), inArray(posts.spaceId, spaceIds), eq(posts.status, "pending")),
    )
    .groupBy(posts.spaceId);
  return Object.fromEntries(rows.map((row) => [row.spaceId, row.total]));
}

export async function postReactionsOf(
  db: DbExecutor,
  orgId: string,
  postIds: string[],
  viewerId: string,
): Promise<Record<string, PostReactions>> {
  if (postIds.length === 0) {
    return {};
  }
  const rows = await db
    .select({
      postId: postReactions.postId,
      emoji: postReactions.emoji,
      count: sql<number>`cast(count(*) as int)`,
      mine: sql<boolean>`bool_or(${postReactions.orgUserId} = ${viewerId})`,
    })
    .from(postReactions)
    .where(and(eq(postReactions.orgId, orgId), inArray(postReactions.postId, postIds)))
    .groupBy(postReactions.postId, postReactions.emoji);
  const byPost: Record<string, PostReactions> = {};
  for (const row of rows) {
    const entry = (byPost[row.postId] ??= { reactions: {} });
    entry.reactions[row.emoji] = row.count;
    if (row.mine) {
      entry.viewerReaction = row.emoji;
    }
  }
  return byPost;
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

export async function bookmarkedPostsAmong(
  db: DbExecutor,
  orgId: string,
  postIds: string[],
  orgUserId: string,
): Promise<string[]> {
  if (postIds.length === 0) {
    return [];
  }
  const rows = await db
    .select({ postId: postBookmarks.postId })
    .from(postBookmarks)
    .where(
      and(
        eq(postBookmarks.orgId, orgId),
        eq(postBookmarks.orgUserId, orgUserId),
        inArray(postBookmarks.postId, postIds),
      ),
    );
  return rows.map((row) => row.postId);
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

export async function findPostFlag(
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
      ),
    )
    .limit(1);
  return row ? toFlag(row) : null;
}

export async function listOpenPostFlags(
  db: DbExecutor,
  orgId: string,
  spaceIds: string[],
  limit: number,
): Promise<PostFlag[]> {
  if (spaceIds.length === 0) {
    return [];
  }
  const rows = await db
    .select({ flag: postFlags })
    .from(postFlags)
    .innerJoin(posts, and(eq(posts.orgId, postFlags.orgId), eq(posts.id, postFlags.postId)))
    .where(
      and(
        eq(postFlags.orgId, orgId),
        sql`${postFlags.id} in (
          select ranked.id from (
            select f.id, row_number() over (partition by p.space_id order by f.created_at, f.id) as rank
            from post_flags f
            join posts p on p.org_id = f.org_id and p.id = f.post_id
            where f.org_id = ${orgId} and ${inArray(sql`p.space_id`, spaceIds)} and f.resolved_at is null
          ) ranked
          where ranked.rank <= ${limit}
        )`,
      ),
    )
    .orderBy(asc(postFlags.createdAt), asc(postFlags.id));
  return rows.map((row) => toFlag(row.flag));
}

export async function flaggedPostCounts(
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
      total: sql<number>`cast(count(distinct ${postFlags.postId}) as int)`,
    })
    .from(postFlags)
    .innerJoin(posts, and(eq(posts.orgId, postFlags.orgId), eq(posts.id, postFlags.postId)))
    .where(
      and(
        eq(postFlags.orgId, orgId),
        inArray(posts.spaceId, spaceIds),
        isNull(postFlags.resolvedAt),
      ),
    )
    .groupBy(posts.spaceId);
  return Object.fromEntries(rows.map((row) => [row.spaceId, row.total]));
}

export async function resolvePostFlags(
  db: DbExecutor,
  orgId: string,
  postId: string,
  resolved: { resolvedAt: Date; resolvedBy: string; resolution: PostFlagResolution },
): Promise<void> {
  await db
    .update(postFlags)
    .set({
      resolvedAt: resolved.resolvedAt,
      resolvedBy: resolved.resolvedBy,
      resolution: resolved.resolution,
    })
    .where(
      and(eq(postFlags.orgId, orgId), eq(postFlags.postId, postId), isNull(postFlags.resolvedAt)),
    );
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
  const [covers, attachments] = await Promise.all([
    db
      .selectDistinct({ assetId: posts.coverAssetId })
      .from(posts)
      .where(
        and(
          eq(posts.orgId, orgId),
          sql`${posts.coverAssetId} = any(${sql.param(assetIds)}::text[])`,
        ),
      ),
    db
      .selectDistinct({ assetId: messageAttachments.assetId })
      .from(messageAttachments)
      .where(
        and(
          eq(messageAttachments.orgId, orgId),
          sql`${messageAttachments.assetId} = any(${sql.param(assetIds)}::text[])`,
        ),
      ),
  ]);
  return [
    ...new Set([...covers, ...attachments].flatMap((row) => (row.assetId ? [row.assetId] : []))),
  ];
}
