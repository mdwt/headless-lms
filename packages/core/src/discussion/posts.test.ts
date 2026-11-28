import { describe, expect, it, vi } from 'vitest';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  UnavailableError,
} from '../shared/errors.js';
import type { Actor } from '../shared/actor.js';
import { actorWith } from '../organizations/index.js';
import type { SpaceDetail } from '../content/index.js';
import type { BodyParser, NewDomainEvent, Scheduler } from '../shared/ports.js';
import { mentionTokens } from './mentions.js';
import { PostServiceImpl } from './posts.js';
import type {
  AssetFiles,
  FileLinkRequest,
  MemberImageReader,
  MemberUpload,
  MemberUploadReader,
} from '../assets/index.js';
import { createFileUrls } from '../assets/index.js';
import type {
  AuthorPermissionReader,
  CommunityAccess,
  CreatePostInput,
  FeedQuery,
  PostReactions,
  DiscussionRepository,
  DiscussionUnitOfWork,
} from './ports.js';
import type { FlaggedComment, Post, PostFlag, Subscription } from '../types/index.js';
import { discussionRepository, profileReader } from './testing.js';
import type { OrgUserPerson } from '../organizations/index.js';

function mentionStore() {
  const rows: { itemType: string; itemId: string; orgUserId: string; createdAt: Date }[] = [];
  const of = (itemType: string, itemId: string) =>
    rows.filter((row) => row.itemType === itemType && row.itemId === itemId);
  const repo = {
    async mentionsOfItem(_orgId, itemType, itemId) {
      return of(itemType, itemId).map((row) => row.orgUserId);
    },
    async mentionsForItems(_orgId, itemType, itemIds) {
      return Object.fromEntries(
        itemIds
          .map((itemId) => [itemId, of(itemType, itemId).map((row) => row.orgUserId)] as const)
          .filter(([, people]) => people.length > 0),
      );
    },
    async syncMentions(_orgId, itemType, itemId, orgUserIds, at) {
      for (const row of of(itemType, itemId)) {
        if (!orgUserIds.includes(row.orgUserId)) {
          rows.splice(rows.indexOf(row), 1);
        }
      }
      const before = of(itemType, itemId).map((row) => row.orgUserId);
      const added = orgUserIds.filter((orgUserId) => !before.includes(orgUserId));
      rows.push(...added.map((orgUserId) => ({ itemType, itemId, orgUserId, createdAt: at })));
      return added;
    },
    async removeMentions(_orgId, itemType, itemId) {
      for (const row of of(itemType, itemId)) {
        rows.splice(rows.indexOf(row), 1);
      }
    },
  } satisfies Partial<DiscussionRepository>;
  return { rows, repo };
}

function subscriptionStore() {
  const rows: Subscription[] = [];
  const same = (row: Subscription, orgUserId: string, itemType: string, itemId: string) =>
    row.orgUserId === orgUserId && row.itemType === itemType && row.itemId === itemId;
  const repo = {
    async upsertSubscription(_orgId, subscription) {
      const index = rows.findIndex((row) =>
        same(row, subscription.orgUserId, subscription.itemType, subscription.itemId),
      );
      if (index >= 0) {
        rows[index] = {
          ...rows[index]!,
          state: subscription.state,
          mutedUntil: subscription.mutedUntil,
        };
        return;
      }
      rows.push({ ...subscription });
    },
    async removeSubscription(_orgId, orgUserId, itemType, itemId) {
      const index = rows.findIndex((row) => same(row, orgUserId, itemType, itemId));
      if (index >= 0) {
        rows.splice(index, 1);
      }
    },
    async subscriptionsForViewer(_orgId, orgUserId, itemType, itemIds) {
      return rows.filter(
        (row) =>
          row.orgUserId === orgUserId && row.itemType === itemType && itemIds.includes(row.itemId),
      );
    },
    async subscriptionsOfItem(_orgId, itemType, itemId) {
      return rows.filter((row) => row.itemType === itemType && row.itemId === itemId);
    },
    async followerIds(_orgId, postId) {
      return rows
        .filter(
          (row) => row.itemType === 'post' && row.itemId === postId && row.state === 'following',
        )
        .map((row) => row.orgUserId);
    },
    async mutedAmong(_orgId, itemType, itemId, orgUserIds, at) {
      return rows
        .filter(
          (row) =>
            row.itemType === itemType &&
            row.itemId === itemId &&
            row.state === 'muted' &&
            orgUserIds.includes(row.orgUserId) &&
            (row.mutedUntil === null || row.mutedUntil > at),
        )
        .map((row) => row.orgUserId);
    },
  } satisfies Partial<DiscussionRepository>;
  return { rows, repo };
}

const AT = new Date('2026-10-21T12:00:00.000Z');
const ORG = 'org-1';

const MODERATOR_ROLE = { key: 'moderator', name: 'Moderator', team: true };
const member = actorWith({ id: 'ou_member', orgId: ORG });
const other = actorWith({ id: 'ou_other', orgId: ORG });
const moderator = actorWith({
  id: 'ou_mod',
  orgId: ORG,
  content: { cmy_1: ['communities:moderate'] },
  contentRoles: { cmy_1: MODERATOR_ROLE },
});
const staff = actorWith({
  id: 'ou_staff',
  orgId: ORG,
  org: ['communities:moderate'],
  orgRole: { key: 'admin', name: 'Admin', team: true },
});
const elsewhere = actorWith({
  id: 'ou_elsewhere',
  orgId: ORG,
  content: { cmy_2: ['communities:moderate'] },
  contentRoles: { cmy_2: MODERATOR_ROLE },
});
const outsider = actorWith({ id: 'ou_out', orgId: ORG });
const PEOPLE: Actor[] = [member, other, moderator, staff, elsewhere, outsider];

function space(over: Partial<SpaceDetail> = {}): SpaceDetail {
  return {
    orgId: ORG,
    id: 'spc_1',
    communityId: 'cmy_1',
    name: 'Announcements',
    description: '',
    seq: 0,
    accessRule: 'all_members',
    capacity: null,
    settings: { comments: true, reactions: true, requireReview: false },
    coverAssetId: null,
    backgroundAssetId: null,
    iconAssetId: null,
    topics: [],
    links: [],
    createdAt: AT,
    updatedAt: AT,
    ...over,
  };
}

function draftInput(over: Partial<CreatePostInput> = {}): CreatePostInput {
  return {
    communityId: 'cmy_1',
    spaceId: 'spc_1',
    title: 'Hello',
    body: 'Body',
    topicId: null,
    extra: {},
    coverAssetId: null,
    mode: 'submit',
    scheduledAt: null,
    ...over,
  };
}

const feed: FeedQuery = { page: 1, pageSize: 20 };

function topic(id: string) {
  return { orgId: ORG, id, spaceId: 'spc_1', name: id, seq: 0, createdAt: AT, updatedAt: AT };
}

function feedOrder(a: Post, b: Post): number {
  if (a.pinned !== b.pinned) {
    return a.pinned ? -1 : 1;
  }
  const at = (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0);
  if (at !== 0) {
    return at;
  }
  return a.id < b.id ? 1 : -1;
}

const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
const signedLink = (assetId: string) => `https://signed.test/${assetId}`;

function testUpload(id: string): MemberUpload {
  const [kind, contentType] = id.includes('pdf')
    ? (['document', 'application/pdf'] as const)
    : id.includes('zip')
      ? (['document', 'application/zip'] as const)
      : id.includes('vid')
        ? (['video', 'video/mp4'] as const)
        : (['image', 'image/png'] as const);
  return { id, kind, filename: `${id}.file`, contentType, size: 10 };
}

const testBodies: BodyParser = {
  parse: (body) => ({
    text: body,
    mentions: mentionTokens(body),
    assetIds: [...new Set([...body.matchAll(/\(asset:([\w-]+)\)/g)].map((match) => match[1]!))],
  }),
};

function harness(options?: {
  open?: boolean;
  spaces?: SpaceDetail[];
  people?: Actor[];
  gone?: string[];
  images?: Partial<
    MemberImageReader & MemberUploadReader & Pick<AssetFiles, 'fileLinks' | 'syncPublicImages'>
  >;
  profiles?: Record<string, Partial<OrgUserPerson>>;
  scheduler?: Partial<Pick<Scheduler, 'at' | 'cancel'>>;
  bodies?: BodyParser;
}) {
  const rows: Post[] = [];
  const closed = new Set<string>();
  const bookmarks: { postId: string; orgUserId: string }[] = [];
  const flags: PostFlag[] = [];
  const commentFlagRows: { spaceId: string; flag: FlaggedComment }[] = [];
  const commentRows: { postId: string; status: 'pending' | 'published' | 'removed' }[] = [];
  const reactions: { postId: string; orgUserId: string; emoji: string }[] = [];
  let current = options?.spaces ?? [space()];
  const calls: NewDomainEvent[][] = [];

  const repo = {
    async publishedPostsBetween(orgId, communityId, from, to) {
      return rows
        .filter(
          (row) =>
            row.orgId === orgId &&
            row.communityId === communityId &&
            row.status === 'published' &&
            row.publishedAt !== null &&
            row.publishedAt > from &&
            row.publishedAt <= to,
        )
        .map((row) => ({
          postId: row.id,
          spaceId: row.spaceId,
          title: row.title,
          orgUserId: row.orgUserId,
          commentCount: commentRows.filter(
            (comment) => comment.postId === row.id && comment.status === 'published',
          ).length,
        }));
    },
    async insertPost(_orgId, post) {
      rows.push({ ...post });
      return { ...post };
    },
    async updatePost(orgId, id, patch) {
      const post = rows.find((row) => row.orgId === orgId && row.id === id);
      if (!post) {
        return null;
      }
      Object.assign(post, patch, { updatedAt: new Date() });
      return { ...post };
    },
    async updatePostIf(orgId, id, guard, patch) {
      const post = rows.find((row) => row.orgId === orgId && row.id === id);
      if (
        !post ||
        post.status !== guard.status ||
        (guard.scheduledAt !== undefined &&
          post.scheduledAt?.getTime() !== guard.scheduledAt.getTime()) ||
        (guard.dueBy !== undefined && (post.scheduledAt === null || post.scheduledAt > guard.dueBy))
      ) {
        return null;
      }
      Object.assign(post, patch, { updatedAt: new Date() });
      return { ...post };
    },
    async findPost(orgId, id) {
      const post = rows.find((row) => row.orgId === orgId && row.id === id);
      return post ? { ...post } : null;
    },
    async findPosts(orgId, ids) {
      return rows
        .filter((row) => row.orgId === orgId && ids.includes(row.id))
        .map((row) => ({ ...row }));
    },
    async listPublishedPosts(orgId, spaceIds, query) {
      const matching = rows
        .filter(
          (row) =>
            row.orgId === orgId &&
            row.status === 'published' &&
            spaceIds.includes(row.spaceId) &&
            (query.topicId === undefined || row.topicId === query.topicId),
        )
        .sort(feedOrder);
      const start = (query.page - 1) * query.pageSize;
      return {
        rows: matching.slice(start, start + query.pageSize).map((row) => ({ ...row })),
        total: matching.length,
        page: query.page,
        pageSize: query.pageSize,
      };
    },
    async listPostsByAuthor(orgId, orgUserId, spaceIds, query) {
      const matching = rows
        .filter(
          (row) =>
            row.orgId === orgId && row.orgUserId === orgUserId && spaceIds.includes(row.spaceId),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
      const start = (query.page - 1) * query.pageSize;
      return {
        rows: matching.slice(start, start + query.pageSize).map((row) => ({ ...row })),
        total: matching.length,
        page: query.page,
        pageSize: query.pageSize,
      };
    },
    async listBookmarkedPosts(orgId, orgUserId, spaceIds, query) {
      const matching = [...bookmarks]
        .reverse()
        .filter((mark) => mark.orgUserId === orgUserId)
        .flatMap((mark) => rows.filter((row) => row.id === mark.postId))
        .filter(
          (row) =>
            row.orgId === orgId &&
            spaceIds.includes(row.spaceId) &&
            (row.orgUserId === orgUserId || query.visibleStatuses.includes(row.status)),
        );
      const start = (query.page - 1) * query.pageSize;
      return {
        rows: matching.slice(start, start + query.pageSize).map((row) => ({ ...row })),
        total: matching.length,
        page: query.page,
        pageSize: query.pageSize,
      };
    },
    async listPendingPosts(orgId, spaceIds, limit) {
      return rows
        .filter(
          (row) =>
            row.orgId === orgId && spaceIds.includes(row.spaceId) && row.status === 'pending',
        )
        .slice(0, limit)
        .map((row) => ({ ...row }));
    },
    async pendingPostCounts(orgId, spaceIds) {
      const counts: Record<string, number> = {};
      for (const row of rows) {
        if (row.orgId === orgId && spaceIds.includes(row.spaceId) && row.status === 'pending') {
          counts[row.spaceId] = (counts[row.spaceId] ?? 0) + 1;
        }
      }
      return counts;
    },
    async postReactionsOf(_orgId, postIds, viewerId) {
      const byPost: Record<string, PostReactions> = {};
      for (const reaction of reactions) {
        if (!postIds.includes(reaction.postId)) {
          continue;
        }
        const counts = (byPost[reaction.postId] ??= { reactions: {} });
        counts.reactions[reaction.emoji] = (counts.reactions[reaction.emoji] ?? 0) + 1;
        if (reaction.orgUserId === viewerId) {
          counts.viewerReaction = reaction.emoji;
        }
      }
      return byPost;
    },
    async setPostReaction(_orgId, postId, orgUserId, emoji) {
      const index = reactions.findIndex(
        (reaction) => reaction.postId === postId && reaction.orgUserId === orgUserId,
      );
      if (index >= 0) {
        reactions.splice(index, 1);
      }
      if (emoji !== null) {
        reactions.push({ postId, orgUserId, emoji });
      }
      return index < 0 && emoji !== null;
    },
    async bookmarkPost(_orgId, postId, orgUserId) {
      if (!bookmarks.some((mark) => mark.postId === postId && mark.orgUserId === orgUserId)) {
        bookmarks.push({ postId, orgUserId });
      }
    },
    async unbookmarkPost(_orgId, postId, orgUserId) {
      const index = bookmarks.findIndex(
        (mark) => mark.postId === postId && mark.orgUserId === orgUserId,
      );
      if (index >= 0) {
        bookmarks.splice(index, 1);
      }
    },
    async bookmarkedPostsAmong(_orgId, postIds, orgUserId) {
      return bookmarks
        .filter((mark) => mark.orgUserId === orgUserId && postIds.includes(mark.postId))
        .map((mark) => mark.postId);
    },
    async insertPostFlag(_orgId, flag) {
      if (flags.some((row) => row.postId === flag.postId && row.orgUserId === flag.orgUserId)) {
        return null;
      }
      flags.push({ ...flag });
      return { ...flag };
    },
    async findPostFlag(_orgId, postId, orgUserId) {
      const flag = flags.find((row) => row.postId === postId && row.orgUserId === orgUserId);
      return flag ? { ...flag } : null;
    },
    async listOpenPostFlags(orgId, spaceIds, limit) {
      const postIds = new Set(
        rows
          .filter((row) => row.orgId === orgId && spaceIds.includes(row.spaceId))
          .map((row) => row.id),
      );
      return flags
        .filter((flag) => flag.orgId === orgId && postIds.has(flag.postId) && !flag.resolvedAt)
        .slice(0, limit)
        .map((flag) => ({ ...flag }));
    },
    async flaggedPostCounts(orgId, spaceIds) {
      const flagged = new Set(
        flags.filter((flag) => flag.orgId === orgId && !flag.resolvedAt).map((flag) => flag.postId),
      );
      const counts: Record<string, number> = {};
      for (const row of rows) {
        if (row.orgId === orgId && spaceIds.includes(row.spaceId) && flagged.has(row.id)) {
          counts[row.spaceId] = (counts[row.spaceId] ?? 0) + 1;
        }
      }
      return counts;
    },
    async resolvePostFlags(orgId, postId, resolved) {
      for (const flag of flags) {
        if (flag.orgId === orgId && flag.postId === postId && !flag.resolvedAt) {
          flag.resolvedAt = resolved.resolvedAt;
          flag.resolvedBy = resolved.resolvedBy;
          flag.resolution = resolved.resolution;
        }
      }
    },
  } satisfies Partial<DiscussionRepository>;

  const access: CommunityAccess = {
    async isCommunityMember() {
      return true;
    },
    async canOpenSpace(_spaceId, actor) {
      if (options?.open === false) {
        return false;
      }
      return actor.id !== outsider.id;
    },
    async canOpen(_space, actor) {
      if (options?.open === false) {
        return false;
      }
      return actor.id !== outsider.id;
    },
    async communityMembersAmong(_orgId, _communityId, orgUserIds) {
      return orgUserIds.filter((id) => id !== outsider.id);
    },
    async spaceOpenersAmong(_orgId, _spaceId, orgUserIds) {
      return orgUserIds.filter((id) => id !== outsider.id && !closed.has(id));
    },
    async openSpaceIds(_communityId, actor) {
      if (actor.id === outsider.id) {
        return [];
      }
      return current.map((item) => item.id);
    },
  };

  const comments = {
    async listOpenCommentFlagsForSpaces(orgId, spaceIds, limit) {
      return commentFlagRows
        .filter(
          (row) =>
            row.flag.orgId === orgId &&
            spaceIds.includes(row.spaceId) &&
            row.flag.resolvedAt === null,
        )
        .slice(0, limit)
        .map((row) => ({ ...row.flag, comment: { ...row.flag.comment } }));
    },
    async flaggedCommentCounts(orgId, spaceIds) {
      const bySpace = new Map<string, Set<string>>();
      for (const row of commentFlagRows) {
        if (
          row.flag.orgId === orgId &&
          spaceIds.includes(row.spaceId) &&
          row.flag.resolvedAt === null
        ) {
          bySpace.set(row.spaceId, (bySpace.get(row.spaceId) ?? new Set()).add(row.flag.commentId));
        }
      }
      return Object.fromEntries([...bySpace].map(([spaceId, ids]) => [spaceId, ids.size]));
    },
    async publishedCommentCounts(_orgId, postIds) {
      const counts: Record<string, number> = {};
      for (const row of commentRows) {
        if (row.status === 'published' && postIds.includes(row.postId)) {
          counts[row.postId] = (counts[row.postId] ?? 0) + 1;
        }
      }
      return counts;
    },
  } satisfies Partial<DiscussionRepository>;

  const people = new Map((options?.people ?? PEOPLE).map((person) => [person.id, person]));
  const personOf = (orgUserId: string) =>
    people.get(orgUserId) ?? actorWith({ id: orgUserId, orgId: ORG });
  const authors: AuthorPermissionReader = {
    async permissionsOfMany(_orgId, orgUserIds) {
      return new Map(orgUserIds.map((id) => [id, personOf(id).permissions]));
    },
    async actorFor(_orgId, orgUserId) {
      return options?.gone?.includes(orgUserId) ? null : personOf(orgUserId);
    },
    systemActor(orgId) {
      return actorWith({ owner: true, id: 'system', orgId });
    },
  };

  const profiles = profileReader(async (_orgId, orgUserIds) =>
      Object.fromEntries(
        orgUserIds.map((id) => [
          id,
          {
            id,
            status: 'active' as const,
            bio: null,
            firstName: 'First',
            lastName: 'Last',
            email: `${id}@example.test`,
            image: null,
            displayName: null,
            headline: null,
            imageAssetOrgId: null,
            imageAssetId: null,
            ...options?.profiles?.[id],
          },
        ]),
      ),
  );

  const mentions = mentionStore();
  const subscriptions = subscriptionStore();
  const discussion = discussionRepository(repo, comments, mentions.repo, subscriptions.repo);
  const tx = { open: false };
  const escapes: string[] = [];
  const uow: DiscussionUnitOfWork = {
    run: async (fn) => {
      tx.open = true;
      try {
        return await fn({
          discussion,
          outbox: {
            async append(events: NewDomainEvent[]) {
              calls.push(events);
            },
          },
        });
      } finally {
        tx.open = false;
      }
    },
  };
  const outsideTx = <T extends object>(name: string, port: T): T =>
    new Proxy(port, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver) as unknown;
        if (typeof value !== 'function') {
          return value;
        }
        return (...args: unknown[]) => {
          if (tx.open) {
            escapes.push(`${name}.${String(key)}`);
          }
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });

  const syncPublicImages = vi.fn(options?.images?.syncPublicImages ?? (async () => {}));
  const scheduler = {
    at: vi.fn(options?.scheduler?.at ?? (async () => {})),
    cancel: vi.fn(options?.scheduler?.cancel ?? (async () => {})),
  };

  const svc = new PostServiceImpl({
    repo: discussion,
    access: outsideTx('access', access),
    content: {
      async getSpace(spaceId) {
        return current.find((item) => item.id === spaceId) ?? null;
      },
    },
    authors,
    profiles,
    images: {
      fileLinks: async (_orgId: string, files: readonly FileLinkRequest[]) =>
        Object.fromEntries(files.map(({ assetId }) => [assetId, signedLink(assetId)])),
      ownsImage: async () => true,
      ownsUpload: async () => true,
      memberUploads: async (_orgId, ids) => ids.map(testUpload),
      ...options?.images,
      syncPublicImages,
    },
    fileUrls,
    bodies: options?.bodies ?? testBodies,
    uow,
    scheduler,
  });

  return {
    svc,
    escapes,
    repo,
    profiles,
    scheduler,
    syncPublicImages,
    rows,
    flags,
    commentFlagRows,
    commentRows,
    calls,
    subscriptions,
    mentions,
    closed,
    setSpaces(next: SpaceDetail[]) {
      current = next;
    },
  };
}

describe('posts', () => {
  it('publishes a member post outright when the space does not require review', async () => {
    const { svc, calls } = harness();
    const post = await svc.create(draftInput(), member);
    expect(post.status).toBe('published');
    expect(post.publishedAt).toBeInstanceOf(Date);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.map((event) => event.type)).toEqual([
      'discussion.post.created',
      'discussion.post.published',
    ]);
    expect(calls[0]?.[0]?.metadata).toEqual({ actorId: member.id });
    expect(calls[0]?.[1]?.metadata).toEqual({ actorId: member.id, previousStatus: null });
  });

  it('sends a member post to pending when the space requires review', async () => {
    const { svc, calls, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const post = await svc.create(draftInput(), member);
    expect(post.status).toBe('pending');
    expect(calls[0]?.map((event) => event.type)).toEqual(['discussion.post.created']);
    expect(calls[0]?.[0]?.metadata).toEqual({ actorId: member.id, previousStatus: null });
  });

  it('publishes a staff post without review', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const post = await svc.create(draftInput(), staff);
    expect(post.status).toBe('published');
  });

  it('publishes a post by a moderator of the community without review', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const post = await svc.create(draftInput(), moderator);
    expect(post.status).toBe('published');
  });

  it('sends a post to review when its author moderates only another community', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const post = await svc.create(draftInput(), elsewhere);
    expect(post.status).toBe('pending');
  });

  it('rejects a topic that is not on the space and takes a post without a topic', async () => {
    const { svc, setSpaces } = harness();
    const topic = {
      orgId: ORG,
      id: 'top_1',
      spaceId: 'spc_1',
      name: 'Welcome',
      seq: 0,
      createdAt: AT,
      updatedAt: AT,
    };
    setSpaces([space({ topics: [topic] })]);
    await expect(svc.create(draftInput(), member)).resolves.toMatchObject({ topicId: null });
    await expect(svc.create(draftInput({ topicId: 'top_missing' }), member)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const post = await svc.create(draftInput({ topicId: 'top_1' }), member);
    expect(post.topicId).toBe('top_1');
  });

  it('refuses a post in a space the person cannot open as if the space did not exist', async () => {
    const { svc, calls } = harness();
    const missing = await svc
      .create(draftInput({ spaceId: 'spc_missing' }), member)
      .catch((error: unknown) => error);
    const closed = await svc.create(draftInput(), outsider).catch((error: unknown) => error);
    expect(missing).toBeInstanceOf(NotFoundError);
    expect(closed).toBeInstanceOf(NotFoundError);
    expect((closed as Error).message.replace('spc_1', 'ID')).toBe(
      (missing as Error).message.replace('spc_missing', 'ID'),
    );
    await expect(svc.spaceFeed('cmy_1', 'spc_1', feed, outsider)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(calls).toHaveLength(0);
  });

  it('answers a post in a space the person cannot open exactly like a missing post', async () => {
    const { svc } = harness();
    const created = await svc.create(draftInput(), member);
    const message = async (run: Promise<unknown>) => {
      const error = await run.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(NotFoundError);
      return (error as Error).message.replace(created.id, 'ID').replace('pst_missing', 'ID');
    };
    const expected = await message(svc.getPost('pst_missing', member));
    for (const run of [
      svc.getPost(created.id, outsider),
      svc.setReaction(created.id, '👍', outsider),
      svc.bookmark(created.id, outsider),
      svc.flag(created.id, 'spam', outsider),
      svc.remove(created.id, null, outsider),
    ]) {
      expect(await message(run)).toBe(expected);
    }
  });

  it('lets only the author edit, and a pending edit says it was already pending', async () => {
    const { svc, calls, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const created = await svc.create(draftInput(), member);
    await expect(svc.update(created.id, { title: 'Nope' }, staff)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const edited = await svc.update(created.id, { title: 'Revised' }, member);
    expect(edited.title).toBe('Revised');
    expect(edited.status).toBe('pending');
    const updated = calls.at(-1)?.[0];
    expect(updated?.type).toBe('discussion.post.updated');
    expect(updated?.metadata).toEqual({ actorId: member.id, previousStatus: 'pending' });
  });

  it('does not mark a published edit with a previous status', async () => {
    const { svc, calls } = harness();
    const created = await svc.create(draftInput(), member);
    await svc.update(created.id, { body: 'More' }, member);
    expect(calls.at(-1)?.[0]?.metadata).toEqual({ actorId: member.id });
  });

  it('approves a pending post as a moderator and publishes it from review', async () => {
    const { svc, calls, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const created = await svc.create(draftInput(), member);
    await expect(svc.approve(created.id, null, member)).rejects.toBeInstanceOf(ForbiddenError);
    const approved = await svc.approve(created.id, null, moderator);
    expect(approved.status).toBe('published');
    expect(calls.at(-1)?.map((event) => event.type)).toEqual(['discussion.post.published']);
    expect(calls.at(-1)?.[0]?.metadata).toEqual({
      actorId: moderator.id,
      previousStatus: 'pending',
    });
  });

  it('lets the author remove their post and leaves its flags open', async () => {
    const { svc, calls, flags } = harness();
    const created = await svc.create(draftInput(), member);
    await svc.flag(created.id, 'spam', other);
    await expect(svc.remove(created.id, null, other)).rejects.toBeInstanceOf(ForbiddenError);
    const removed = await svc.remove(created.id, null, member);
    expect(removed.status).toBe('removed');
    expect(removed.removedBy).toBe(member.id);
    expect(flags[0]).toMatchObject({ resolvedAt: null, resolution: null, resolvedBy: null });
    expect(calls.at(-1)?.[0]).toMatchObject({
      type: 'discussion.post.removed',
      metadata: { actorId: member.id, previousStatus: 'published' },
    });
  });

  it('resolves the flags as removed when a moderator removes the post', async () => {
    const { svc, flags } = harness();
    const created = await svc.create(draftInput(), member);
    await svc.flag(created.id, 'spam', other);
    await svc.remove(created.id, null, moderator);
    expect(flags[0]).toMatchObject({ resolution: 'removed', resolvedBy: moderator.id });
  });

  it('refuses to remove a draft or a scheduled post', async () => {
    const { svc, calls } = harness();
    const draft = await svc.create(draftInput({ mode: 'draft' }), member);
    const scheduled = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: new Date(Date.now() + 24 * 60 * 60_000) }),
      member,
    );
    calls.length = 0;
    await expect(svc.remove(draft.id, null, member)).rejects.toBeInstanceOf(ConflictError);
    await expect(svc.remove(scheduled.id, null, member)).rejects.toBeInstanceOf(ConflictError);
    expect(calls).toHaveLength(0);
  });

  it('refuses to schedule a post that is awaiting review', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const created = await svc.create(draftInput(), member);
    expect(created.status).toBe('pending');
    await expect(
      svc.schedule(created.id, new Date('2026-10-22T08:00:00.000Z'), member),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('finds a post to moderate only in the community it names', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const created = await svc.create(draftInput(), member);
    await expect(svc.approve(created.id, 'cmy_other', staff)).rejects.toBeInstanceOf(NotFoundError);
    expect((await svc.approve(created.id, 'cmy_1', staff)).status).toBe('published');
    await svc.flag(created.id, 'spam', other);
    await expect(
      svc.resolveFlags(created.id, 'dismissed', 'cmy_other', staff),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(svc.remove(created.id, 'cmy_other', staff)).rejects.toBeInstanceOf(NotFoundError);
    expect((await svc.remove(created.id, 'cmy_1', staff)).status).toBe('removed');
    await expect(svc.restore(created.id, 'cmy_other', staff)).rejects.toBeInstanceOf(NotFoundError);
    expect((await svc.restore(created.id, 'cmy_1', staff)).status).toBe('pending');
  });

  it('restores a removed post to published', async () => {
    const { svc } = harness();
    const created = await svc.create(draftInput(), member);
    const removed = await svc.remove(created.id, null, member);
    const restored = await svc.restore(removed.id, null, staff);
    expect(restored.status).toBe('published');
    expect(restored.removedBy).toBeNull();
    expect(restored.publishedAt).toBeInstanceOf(Date);
  });

  it('restores a member post to review when the space requires it', async () => {
    const { svc, calls, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const created = await svc.create(draftInput(), member);
    const removed = await svc.remove(created.id, null, member);
    const restored = await svc.restore(removed.id, null, moderator);
    expect(restored.status).toBe('pending');
    expect(restored.publishedAt).toBeNull();
    expect(calls.at(-1)?.[0]).toMatchObject({
      type: 'discussion.post.updated',
      metadata: { actorId: moderator.id, previousStatus: 'removed' },
    });
    const staffPost = await svc.create(draftInput({ title: 'Staff' }), staff);
    const staffRemoved = await svc.remove(staffPost.id, null, staff);
    const staffRestored = await svc.restore(staffRemoved.id, null, moderator);
    expect(staffRestored.status).toBe('published');
  });

  it('lets a moderator pin and close comments, and refuses a member', async () => {
    const { svc, calls } = harness();
    const created = await svc.create(draftInput(), member);
    await expect(svc.pin(created.id, member)).rejects.toBeInstanceOf(ForbiddenError);
    const pinned = await svc.pin(created.id, moderator);
    expect(pinned.pinned).toBe(true);
    const closed = await svc.closeComments(created.id, moderator);
    expect(closed.commentsClosed).toBe(true);
    expect(calls.at(-1)?.[0]?.type).toBe('discussion.post.updated');
  });

  it('hides drafts from other members and serves the published feed pinned first', async () => {
    const { svc, rows } = harness();
    const draft = await svc.create(draftInput({ mode: 'draft', title: 'Draft' }), member);
    await expect(svc.getPost(draft.id, other)).rejects.toBeInstanceOf(NotFoundError);
    await expect(svc.getPost(draft.id, member)).resolves.toMatchObject({ title: 'Draft' });
    const older = await svc.create(draftInput({ title: 'Older' }), member);
    const newer = await svc.create(draftInput({ title: 'Newer' }), member);
    const olderRow = rows.find((row) => row.id === older.id);
    const newerRow = rows.find((row) => row.id === newer.id);
    if (olderRow?.publishedAt && newerRow?.publishedAt) {
      olderRow.publishedAt = new Date('2026-10-01T00:00:00.000Z');
      newerRow.publishedAt = new Date('2026-10-20T00:00:00.000Z');
      newerRow.pinned = true;
    }
    const page = await svc.spaceFeed('cmy_1', 'spc_1', feed, other);
    expect(page.rows.map((row) => row.title)).toEqual(['Newer', 'Older']);
    expect(page.rows.some((row) => row.id === draft.id)).toBe(false);
  });

  it('reads the authors and mentioned people of a feed page from organizations in one call each', async () => {
    const { svc, profiles } = harness({
      profiles: { [other.id]: { status: 'invited', firstName: null, lastName: null } },
    });
    await svc.create(draftInput({ title: 'One' }), member);
    await svc.create(draftInput({ title: 'Two', body: `Hi <@${other.id}>` }), staff);
    const asked: string[][] = [];
    const read = profiles.getOrgUserProfilesByIds;
    profiles.getOrgUserProfilesByIds = async (orgId, ids) => {
      asked.push([...ids].sort());
      return read(orgId, ids);
    };
    const page = await svc.spaceFeed('cmy_1', 'spc_1', feed, member);
    expect(asked).toEqual(expect.arrayContaining([[member.id, staff.id].sort(), [other.id]]));
    expect(asked).toHaveLength(2);
    expect(page.rows.find((row) => row.title === 'Two')?.mentions).toEqual([
      { orgUserId: other.id, name: 'A member' },
    ]);
  });

  it('reads the member feed from the spaces the person can open', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([space(), space({ id: 'spc_2', name: 'Other', seq: 1 })]);
    await svc.create(draftInput(), member);
    await svc.create(draftInput({ spaceId: 'spc_2', title: 'Second' }), member);
    const page = await svc.memberFeed('cmy_1', feed, member);
    expect(page.rows).toHaveLength(2);
    expect(page.total).toBe(2);
    const hidden = await svc.memberFeed('cmy_1', feed, outsider);
    expect(hidden.rows).toHaveLength(0);
  });

  it('flags a visible post once and lets a moderator resolve the flag without an event', async () => {
    const { svc, calls, flags } = harness();
    const created = await svc.create(draftInput(), member);
    const flagged = await svc.flag(created.id, 'spam', other);
    expect(calls.at(-1)?.[0]?.type).toBe('discussion.post.reported');
    const reported = calls.length;
    const again = await svc.flag(created.id, 'again', other);
    expect(again).toMatchObject({ id: flagged.id, reason: 'spam' });
    expect(calls).toHaveLength(reported);
    expect(flags).toHaveLength(1);
    const before = calls.length;
    await expect(svc.resolveFlags(created.id, 'dismissed', null, other)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await svc.resolveFlags(created.id, 'dismissed', null, moderator);
    expect(calls).toHaveLength(before);
    expect(flags.find((flag) => flag.id === flagged.id)?.resolution).toBe('dismissed');
  });

  it('refuses a reaction when reactions are off', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: false, requireReview: false } })]);
    const created = await svc.create(draftInput(), member);
    await expect(svc.setReaction(created.id, '👍', other)).rejects.toBeInstanceOf(ForbiddenError);
    await svc.setReactions(created.id, true, moderator);
    const counts = await svc.setReaction(created.id, '👍', other);
    expect(counts.viewerReaction).toBe('👍');
  });

  it('shows pending posts and open flags to a moderator and refuses a member', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const created = await svc.create(draftInput(), member);
    await svc.flag(created.id, 'check', moderator);
    await expect(svc.moderationQueue('cmy_1', 'spc_1', member)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const queue = await svc.moderationQueue('cmy_1', 'spc_1', moderator);
    expect(queue.pending.map((post) => post.id)).toEqual([created.id]);
    expect(queue.flags).toHaveLength(1);
    expect(queue.flaggedPosts.map((post) => post.id)).toEqual([created.id]);
    expect(queue.commentFlags).toEqual([]);
  });

  it("reads the whole community's queue at once, with each space's counts, and refuses a member", async () => {
    const { svc, setSpaces, commentFlagRows } = harness();
    const review = { comments: true, reactions: true, requireReview: true };
    setSpaces([
      space({ settings: review }),
      space({ id: 'spc_2', name: 'Critique', settings: review }),
      space({ id: 'spc_3', name: 'Quiet', settings: review }),
    ]);
    const first = await svc.create(draftInput(), member);
    const second = await svc.create(draftInput({ spaceId: 'spc_2' }), member);
    await svc.create(draftInput({ spaceId: 'spc_2' }), member);
    await svc.flag(second.id, 'check', moderator);
    commentFlagRows.push({
      spaceId: 'spc_2',
      flag: {
        id: 'crp_1',
        orgId: ORG,
        commentId: 'cmt_1',
        orgUserId: other.id,
        reason: 'spam',
        resolvedAt: null,
        resolution: null,
        resolvedBy: null,
        createdAt: AT,
        updatedAt: AT,
        comment: {
          id: 'cmt_1',
          postId: second.id,
          spaceId: 'spc_2',
          body: 'Buy now',
          orgUserId: member.id,
          status: 'published',
        },
      },
    });

    await expect(svc.communityModerationQueue('cmy_1', member)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const queue = await svc.communityModerationQueue('cmy_1', moderator);
    expect(queue.pending.map((post) => post.id)).toContain(first.id);
    expect(queue.pending).toHaveLength(3);
    expect(queue.flags).toHaveLength(1);
    expect(queue.flaggedPosts.map((post) => post.id)).toEqual([second.id]);
    expect(queue.commentFlags.map((flag) => flag.comment.spaceId)).toEqual(['spc_2']);
    expect(queue.counts).toEqual([
      { spaceId: 'spc_1', pending: 1, flaggedPosts: 0, flaggedComments: 0 },
      { spaceId: 'spc_2', pending: 2, flaggedPosts: 1, flaggedComments: 1 },
      { spaceId: 'spc_3', pending: 0, flaggedPosts: 0, flaggedComments: 0 },
    ]);
  });

  it('caps each queue list at the oldest hundred', async () => {
    const { svc, commentFlagRows } = harness();
    const flag: FlaggedComment = {
      id: 'crp_0',
      orgId: ORG,
      commentId: 'cmt_1',
      orgUserId: other.id,
      reason: 'spam',
      resolvedAt: null,
      resolution: null,
      resolvedBy: null,
      createdAt: AT,
      updatedAt: AT,
      comment: {
        id: 'cmt_1',
        postId: 'pst_1',
        spaceId: 'spc_1',
        body: 'x',
        orgUserId: member.id,
        status: 'published',
      },
    };
    for (let i = 0; i < 105; i++) {
      commentFlagRows.push({ spaceId: 'spc_1', flag: { ...flag, id: `crp_${i}` } });
    }
    const queue = await svc.moderationQueue('cmy_1', 'spc_1', moderator);
    expect(queue.commentFlags).toHaveLength(100);
    expect(queue.commentFlags[0]?.id).toBe('crp_0');
  });

  it('includes open comment flags on that space and leaves resolved and other spaces out', async () => {
    const { svc, commentFlagRows } = harness();
    const open: FlaggedComment = {
      id: 'crp_open',
      orgId: ORG,
      commentId: 'cmt_1',
      orgUserId: other.id,
      reason: 'spam',
      resolvedAt: null,
      resolution: null,
      resolvedBy: null,
      createdAt: AT,
      updatedAt: AT,
      comment: {
        id: 'cmt_1',
        postId: 'pst_1',
        spaceId: 'spc_1',
        body: 'Buy now',
        orgUserId: member.id,
        status: 'published',
      },
    };
    commentFlagRows.push(
      { spaceId: 'spc_1', flag: open },
      {
        spaceId: 'spc_1',
        flag: {
          ...open,
          id: 'crp_resolved',
          resolvedAt: AT,
          resolution: 'dismissed',
          resolvedBy: moderator.id,
        },
      },
      { spaceId: 'spc_2', flag: { ...open, id: 'crp_other', commentId: 'cmt_2' } },
    );
    const queue = await svc.moderationQueue('cmy_1', 'spc_1', moderator);
    expect(queue.commentFlags.map((flag) => flag.id)).toEqual(['crp_open']);
    expect(queue.commentFlags[0]?.comment).toMatchObject({
      id: 'cmt_1',
      postId: 'pst_1',
      body: 'Buy now',
      orgUserId: member.id,
      status: 'published',
    });
  });

  it("carries each flagged comment's author, named as other author views name them", async () => {
    const { svc, commentFlagRows } = harness({
      profiles: { [member.id]: { displayName: 'Sarah', firstName: 'Sarah', lastName: 'Jones' } },
    });
    commentFlagRows.push({
      spaceId: 'spc_1',
      flag: {
        id: 'crp_1',
        orgId: ORG,
        commentId: 'cmt_1',
        orgUserId: other.id,
        reason: 'spam',
        resolvedAt: null,
        resolution: null,
        resolvedBy: null,
        createdAt: AT,
        updatedAt: AT,
        comment: {
          id: 'cmt_1',
          postId: 'pst_1',
          spaceId: 'spc_1',
          body: 'Buy now',
          orgUserId: member.id,
          status: 'published',
        },
      },
    });
    const queue = await svc.moderationQueue('cmy_1', 'spc_1', moderator);
    expect(queue.commentFlags[0]?.comment.author).toMatchObject({
      id: member.id,
      displayName: 'Sarah',
      firstName: 'Sarah',
      lastName: 'Jones',
    });
  });

  it('refuses a cover the author did not upload', async () => {
    const { svc } = harness({ images: { ownsImage: async () => false } });
    await expect(
      svc.create(draftInput({ coverAssetId: 'ast_paid' }), member),
    ).rejects.toBeInstanceOf(NotFoundError);
    const created = await svc.create(draftInput(), member);
    await expect(
      svc.update(created.id, { coverAssetId: 'ast_paid' }, member),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses to submit a draft whose topic the space no longer allows', async () => {
    const { svc, calls, setSpaces } = harness();
    setSpaces([space({ topics: [topic('top_1')] })]);
    const draft = await svc.create(draftInput({ mode: 'draft', topicId: 'top_1' }), member);
    setSpaces([space({ topics: [topic('top_2')] })]);
    calls.length = 0;
    await expect(svc.submit(draft.id, member)).rejects.toBeInstanceOf(NotFoundError);
    expect(calls).toHaveLength(0);
  });

  it('keeps drafts and scheduled posts from moderators and staff, and shows them pending and removed', async () => {
    const { svc, setSpaces } = harness();
    const draft = await svc.create(draftInput({ mode: 'draft' }), member);
    const scheduled = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: new Date(Date.now() + 24 * 60 * 60_000) }),
      member,
    );
    for (const reader of [moderator, staff]) {
      await expect(svc.getPost(draft.id, reader)).rejects.toBeInstanceOf(NotFoundError);
      await expect(svc.getPost(scheduled.id, reader)).rejects.toBeInstanceOf(NotFoundError);
      await expect(svc.pin(draft.id, reader)).rejects.toBeInstanceOf(NotFoundError);
    }
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const pending = await svc.create(draftInput(), member);
    await expect(svc.getPost(pending.id, moderator)).resolves.toMatchObject({
      status: 'pending',
    });
    await svc.remove(pending.id, null, moderator);
    await expect(svc.getPost(pending.id, staff)).resolves.toMatchObject({
      status: 'removed',
    });
  });

  it('refuses a space of another community on create, feed and queue', async () => {
    const { svc, calls } = harness();
    await expect(
      svc.create(draftInput({ communityId: 'cmy_other' }), member),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(calls).toHaveLength(0);
    await expect(svc.spaceFeed('cmy_other', 'spc_1', feed, member)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(svc.moderationQueue('cmy_other', 'spc_1', moderator)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('lists your own posts in every status and the posts you bookmarked that you can still see', async () => {
    const { svc } = harness();
    const draft = await svc.create(draftInput({ mode: 'draft', title: 'Draft' }), member);
    const published = await svc.create(draftInput({ title: 'Published' }), member);
    await svc.create(draftInput({ title: 'Theirs' }), other);
    const own = await svc.listOwn('cmy_1', feed, member);
    expect(own.rows.map((post) => post.id).sort()).toEqual([draft.id, published.id].sort());
    expect(own.total).toBe(2);
    expect(own.rows[0]?.author.id).toBe(member.id);

    const theirs = await svc.create(draftInput({ title: 'Saved' }), other);
    await svc.bookmark(theirs.id, member);
    await svc.bookmark(published.id, other);
    const saved = await svc.listBookmarked('cmy_1', feed, member);
    expect(saved.rows.map((post) => post.id)).toEqual([theirs.id]);
    expect(saved.rows[0]?.bookmarked).toBe(true);
    await svc.remove(theirs.id, null, moderator);
    expect((await svc.listBookmarked('cmy_1', feed, member)).rows).toEqual([]);
    expect((await svc.listBookmarked('cmy_1', feed, moderator)).rows).toEqual([]);
    await svc.bookmark(theirs.id, moderator);
    expect(
      (await svc.listBookmarked('cmy_1', feed, moderator)).rows.map((post) => post.id),
    ).toEqual([theirs.id]);
    expect((await svc.listOwn('cmy_1', feed, outsider)).rows).toEqual([]);
  });

  it('pages own posts and bookmarks newest first and carries the total', async () => {
    const { svc, rows } = harness();
    const ids: string[] = [];
    for (const [index, title] of ['One', 'Two', 'Three'].entries()) {
      const post = await svc.create(draftInput({ title }), member);
      const row = rows.find((item) => item.id === post.id);
      row!.createdAt = new Date(AT.getTime() + index * 60_000);
      ids.push(post.id);
      await svc.bookmark(post.id, other);
    }
    const first = await svc.listOwn('cmy_1', { page: 1, pageSize: 2 }, member);
    expect(first.rows.map((post) => post.id)).toEqual([ids[2], ids[1]]);
    expect(first).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    const second = await svc.listOwn('cmy_1', { page: 2, pageSize: 2 }, member);
    expect(second.rows.map((post) => post.id)).toEqual([ids[0]]);
    const saved = await svc.listBookmarked('cmy_1', { page: 1, pageSize: 2 }, other);
    expect(saved.rows.map((post) => post.id)).toEqual([ids[2], ids[1]]);
    expect(saved).toMatchObject({ total: 3, page: 1, pageSize: 2 });
  });

  it('carries reaction counts, the viewer reaction, comment count, subscription and bookmark on every post view', async () => {
    const { svc, commentRows, subscriptions } = harness();
    const post = await svc.create(draftInput(), member);
    await svc.create(draftInput({ title: 'Other' }), member);
    await svc.setReaction(post.id, '👍', member);
    await svc.setReaction(post.id, '👍', other);
    await svc.setReaction(post.id, '🎉', moderator);
    await subscriptions.repo.upsertSubscription(ORG, {
      orgId: ORG,
      orgUserId: other.id,
      itemType: 'post',
      itemId: post.id,
      state: 'following',
      mutedUntil: null,
      createdAt: AT,
    });
    await svc.bookmark(post.id, other);
    commentRows.push(
      { postId: post.id, status: 'published' },
      { postId: post.id, status: 'published' },
      { postId: post.id, status: 'pending' },
      { postId: post.id, status: 'removed' },
    );
    const state = {
      reactions: { '👍': 2, '🎉': 1 },
      commentCount: 2,
    };
    expect(await svc.getPost(post.id, other)).toMatchObject({
      ...state,
      viewerReaction: '👍',
      subscription: { state: 'following', mutedUntil: null },
      bookmarked: true,
    });
    expect(await svc.getPost(post.id, moderator)).toMatchObject({
      ...state,
      viewerReaction: '🎉',
      subscription: null,
      bookmarked: false,
    });
    const bare = { reactions: {}, viewerReaction: null, commentCount: 0 };
    const feedPage = await svc.spaceFeed('cmy_1', 'spc_1', feed, other);
    expect(feedPage.rows.find((row) => row.id === post.id)).toMatchObject({
      ...state,
      viewerReaction: '👍',
      subscription: { state: 'following', mutedUntil: null },
      bookmarked: true,
    });
    expect(feedPage.rows.find((row) => row.title === 'Other')).toMatchObject({
      ...bare,
      subscription: null,
      bookmarked: false,
    });
    expect(
      (await svc.memberFeed('cmy_1', feed, member)).rows.find((row) => row.id === post.id),
    ).toMatchObject({
      viewerReaction: '👍',
      subscription: null,
      bookmarked: false,
    });
    expect(
      (await svc.listOwn('cmy_1', feed, member)).rows.find((row) => row.id === post.id),
    ).toMatchObject(state);
    expect((await svc.listBookmarked('cmy_1', feed, other)).rows[0]).toMatchObject({
      ...state,
      bookmarked: true,
    });
    expect(await svc.pin(post.id, moderator)).toMatchObject({
      ...state,
      viewerReaction: '🎉',
    });
    await subscriptions.repo.removeSubscription(ORG, other.id, 'post', post.id);
    await svc.unbookmark(post.id, other);
    await svc.setReaction(post.id, null, other);
    expect(await svc.getPost(post.id, other)).toMatchObject({
      reactions: { '👍': 1, '🎉': 1 },
      viewerReaction: null,
      subscription: null,
      bookmarked: false,
    });
  });

  it('pages a feed by page and size, pinned first, then newest, then id', async () => {
    const { svc, rows } = harness();
    const titles = ['One', 'Two', 'Three', 'Four', 'Five'];
    for (const [index, title] of titles.entries()) {
      const post = await svc.create(draftInput({ title }), member);
      const row = rows.find((item) => item.id === post.id);
      if (row) {
        row.publishedAt = new Date(Date.UTC(2026, 9, 1 + index));
        row.pinned = title === 'Two';
      }
    }
    const first = await svc.spaceFeed('cmy_1', 'spc_1', { page: 1, pageSize: 2 }, other);
    expect(first.rows.map((row) => row.title)).toEqual(['Two', 'Five']);
    expect(first).toMatchObject({ total: 5, page: 1, pageSize: 2 });
    const second = await svc.memberFeed('cmy_1', { page: 2, pageSize: 2 }, other);
    expect(second.rows.map((row) => row.title)).toEqual(['Four', 'Three']);
    const last = await svc.spaceFeed('cmy_1', 'spc_1', { page: 3, pageSize: 2 }, other);
    expect(last.rows.map((row) => row.title)).toEqual(['One']);
    expect(last).toMatchObject({ total: 5, page: 3, pageSize: 2 });
    const beyond = await svc.spaceFeed('cmy_1', 'spc_1', { page: 4, pageSize: 2 }, other);
    expect(beyond.rows).toEqual([]);
    expect(beyond.total).toBe(5);
  });

  it('serves each post with its author profile, and the photo only when it is in this org', async () => {
    const { svc } = harness({
      profiles: {
        ou_member: {
          displayName: 'Sarah Lee',
          headline: 'Founder at Acme',
          imageAssetOrgId: ORG,
          imageAssetId: 'ast_photo',
        },
        ou_other: { imageAssetOrgId: 'org-2', imageAssetId: 'ast_elsewhere', image: 'https://img' },
      },
    });
    const mine = await svc.create(draftInput({ title: 'Mine' }), member);
    await svc.create(draftInput({ title: 'Theirs' }), other);
    const read = await svc.getPost(mine.id, other);
    expect(read.author).toEqual({
      id: member.id,
      firstName: 'First',
      lastName: 'Last',
      displayName: 'Sarah Lee',
      headline: 'Founder at Acme',
      image: null,
      imageAssetId: 'ast_photo',
      imageUrl: fileUrls.publicImage(ORG, member.id, 'ast_photo'),
      team: false,
      roleName: null,
    });
    const feedPage = await svc.spaceFeed('cmy_1', 'spc_1', feed, member);
    const theirs = feedPage.rows.find((row) => row.title === 'Theirs');
    expect(theirs?.author).toMatchObject({
      displayName: 'First Last',
      image: 'https://img',
      imageAssetId: null,
      imageUrl: null,
    });
  });

  it('serves the cover and author photo URLs from every call that returns a post', async () => {
    const { svc, setSpaces } = harness({
      profiles: { ou_member: { imageAssetOrgId: ORG, imageAssetId: 'ast_photo' } },
    });
    const signed = {
      coverUrl: expect.stringMatching(
        /^(https:\/\/signed\.test\/ast_cover|https:\/\/cdn\.test\/public\/org-1\/[^/]+\/ast_cover)$/,
      ),
      author: { imageUrl: fileUrls.publicImage(ORG, member.id, 'ast_photo') },
    };
    const created = await svc.create(draftInput({ coverAssetId: 'ast_cover' }), member);
    expect(created).toMatchObject(signed);
    const id = created.id;
    expect(await svc.update(id, { title: 'Hello' }, member)).toMatchObject(signed);
    expect(await svc.update(id, { title: 'Revised' }, member)).toMatchObject(signed);
    expect(await svc.getPost(id, other)).toMatchObject(signed);
    expect(await svc.pin(id, moderator)).toMatchObject(signed);
    expect(await svc.pin(id, moderator)).toMatchObject(signed);
    expect(await svc.unpin(id, moderator)).toMatchObject(signed);
    expect(await svc.closeComments(id, moderator)).toMatchObject(signed);
    expect(await svc.openComments(id, moderator)).toMatchObject(signed);
    expect(await svc.setReactions(id, false, moderator)).toMatchObject(signed);
    expect((await svc.spaceFeed('cmy_1', 'spc_1', feed, other)).rows[0]).toMatchObject(signed);
    expect((await svc.memberFeed('cmy_1', feed, other)).rows[0]).toMatchObject(signed);
    expect((await svc.listOwn('cmy_1', feed, member)).rows[0]).toMatchObject(signed);
    await svc.bookmark(id, other);
    expect((await svc.listBookmarked('cmy_1', feed, other)).rows[0]).toMatchObject(signed);
    expect(await svc.remove(id, null, member)).toMatchObject(signed);
    expect(await svc.restore(id, null, moderator)).toMatchObject(signed);

    const draft = await svc.create(
      draftInput({ mode: 'draft', coverAssetId: 'ast_cover' }),
      member,
    );
    expect(draft).toMatchObject(signed);
    expect(
      await svc.schedule(draft.id, new Date(Date.now() + 24 * 60 * 60_000), member),
    ).toMatchObject(signed);
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const submitted = await svc.submit(draft.id, member);
    expect(submitted).toMatchObject({ status: 'pending', ...signed });
    const queue = await svc.moderationQueue('cmy_1', 'spc_1', moderator);
    expect(queue.pending[0]).toMatchObject(signed);
    expect(await svc.approve(draft.id, null, moderator)).toMatchObject(signed);
  });

  it('serves no cover URL for a post without a cover, a public one when published and a signed one otherwise', async () => {
    const { svc } = harness();
    const bare = await svc.create(draftInput(), member);
    expect(bare).toMatchObject({ coverAssetId: null, coverUrl: null, author: { imageUrl: null } });
    const covered = await svc.create(draftInput({ coverAssetId: 'ast_cover' }), member);
    expect(covered.status).toBe('published');
    expect(covered.coverUrl).toBe(fileUrls.publicImage(ORG, covered.id, 'ast_cover'));
    const draft = await svc.create(
      draftInput({ mode: 'draft', coverAssetId: 'ast_cover' }),
      member,
    );
    expect(draft.coverUrl).toBe(signedLink('ast_cover'));
  });

  it('publishes the cover when a post is published and withdraws it when the post is removed', async () => {
    const { svc, syncPublicImages } = harness();
    const draft = await svc.create(
      draftInput({ mode: 'draft', coverAssetId: 'ast_cover' }),
      member,
    );
    await svc.submit(draft.id, member);
    const removed = await svc.remove(draft.id, null, member);
    expect(removed.coverUrl).toBe(signedLink('ast_cover'));
    expect(syncPublicImages.mock.calls).toEqual([
      [ORG, draft.id, []],
      [ORG, draft.id, ['ast_cover']],
      [ORG, draft.id, []],
    ]);
  });

  it('links a draft cover only for whoever can read the draft', async () => {
    const { svc } = harness();
    const draft = await svc.create(
      draftInput({ mode: 'draft', title: 'Draft', coverAssetId: 'ast_cover' }),
      member,
    );
    await expect(svc.getPost(draft.id, other)).rejects.toThrow(NotFoundError);
    await expect(svc.getPost(draft.id, outsider)).rejects.toThrow(NotFoundError);
    expect((await svc.getPost(draft.id, member)).coverUrl).toBe(signedLink('ast_cover'));
  });
});

describe('scheduled posts', () => {
  const later = () => new Date(Date.now() + 60 * 60_000);
  const payloadOf = (id: string) => ({ orgId: ORG, postId: id });

  it('arms the publish job at the scheduled time when a post is created scheduled', async () => {
    const { svc, scheduler } = harness();
    const when = later();
    const created = await svc.create(draftInput({ mode: 'schedule', scheduledAt: when }), member);
    expect(created.status).toBe('scheduled');
    expect(scheduler.at).toHaveBeenCalledWith(
      'discussion.post.publish',
      when,
      created.id,
      payloadOf(created.id),
    );
  });

  it('reverts a new scheduled post to a draft and fails with UnavailableError when the timer is refused', async () => {
    const { svc, rows, calls } = harness({
      scheduler: {
        at: async () => {
          throw new Error('hatchet down');
        },
      },
    });
    const refused = await svc
      .create(draftInput({ mode: 'schedule', scheduledAt: later() }), member)
      .catch((err: unknown) => err);
    expect(refused).toBeInstanceOf(UnavailableError);
    expect(rows[0]).toMatchObject({ status: 'draft', scheduledAt: null });
    expect((refused as UnavailableError).details).toEqual({ postId: rows[0]?.id });
    expect(calls.map((events) => events.map((event) => event.type))).toEqual([
      ['discussion.post.created'],
      ['discussion.post.updated'],
    ]);
    expect(calls[1]?.[0]).toMatchObject({
      data: { status: 'draft', scheduledAt: null },
      metadata: { actorId: member.id, previousStatus: 'scheduled' },
    });
  });

  it('reverts a scheduled draft to a draft when the timer is refused', async () => {
    const { svc, rows, calls } = harness({
      scheduler: {
        at: async () => {
          throw new Error('hatchet down');
        },
      },
    });
    const draft = await svc.create(draftInput({ mode: 'draft' }), member);
    calls.length = 0;
    await expect(svc.schedule(draft.id, later(), member)).rejects.toBeInstanceOf(UnavailableError);
    expect(rows[0]).toMatchObject({ status: 'draft', scheduledAt: null });
    expect(calls.at(-1)?.[0]).toMatchObject({
      type: 'discussion.post.updated',
      data: { status: 'draft', scheduledAt: null },
    });
  });

  it('moves a scheduled post and its timer, and restores the old time when the timer is refused', async () => {
    const { svc, rows, calls, scheduler } = harness();
    const first = later();
    const created = await svc.create(draftInput({ mode: 'schedule', scheduledAt: first }), member);
    const second = new Date(first.getTime() + 60 * 60_000);
    await svc.schedule(created.id, second, member);
    expect(scheduler.at).toHaveBeenLastCalledWith(
      'discussion.post.publish',
      second,
      created.id,
      payloadOf(created.id),
    );
    expect(rows[0]?.scheduledAt).toEqual(second);

    scheduler.at.mockRejectedValueOnce(new Error('hatchet down'));
    calls.length = 0;
    const third = new Date(second.getTime() + 60 * 60_000);
    await expect(svc.schedule(created.id, third, member)).rejects.toBeInstanceOf(UnavailableError);
    expect(rows[0]).toMatchObject({ status: 'scheduled', scheduledAt: second });
    expect(calls.map((events) => events[0]?.type)).toEqual([
      'discussion.post.updated',
      'discussion.post.updated',
    ]);
    expect(calls[1]?.[0]?.metadata).toEqual({ actorId: member.id });
  });

  it('refuses to move a post the timer published meanwhile', async () => {
    const { svc, repo, rows } = harness();
    const created = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: later() }),
      member,
    );
    const find = repo.findPost.bind(repo);
    vi.spyOn(repo, 'findPost').mockImplementationOnce(async (orgId, id) => {
      const post = await find(orgId, id);
      Object.assign(rows[0]!, { status: 'published', scheduledAt: null, publishedAt: new Date() });
      return post;
    });
    await expect(svc.schedule(created.id, later(), member)).rejects.toBeInstanceOf(ConflictError);
    expect(rows[0]?.status).toBe('published');
  });

  it('unschedules the author’s post to a draft, emits the update, then cancels the timer', async () => {
    const { svc, calls, scheduler } = harness();
    const created = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: later() }),
      member,
    );
    calls.length = 0;
    const view = await svc.unschedule(created.id, member);
    expect(view).toMatchObject({ status: 'draft', scheduledAt: null });
    expect(calls).toEqual([
      [
        expect.objectContaining({
          type: 'discussion.post.updated',
          data: expect.objectContaining({ status: 'draft', scheduledAt: null }),
          metadata: { actorId: member.id, previousStatus: 'scheduled' },
        }),
      ],
    ]);
    expect(scheduler.cancel).toHaveBeenCalledWith('discussion.post.publish', created.id);
  });

  it('refuses to unschedule a post that is not scheduled, or someone else’s', async () => {
    const { svc, scheduler } = harness();
    const draft = await svc.create(draftInput({ mode: 'draft' }), member);
    await expect(svc.unschedule(draft.id, member)).rejects.toBeInstanceOf(ConflictError);
    const scheduled = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: later() }),
      member,
    );
    await expect(svc.unschedule(scheduled.id, moderator)).rejects.toBeInstanceOf(NotFoundError);
    expect(scheduler.cancel).not.toHaveBeenCalled();
  });

  it('unschedules even when the timer cannot be cancelled', async () => {
    const { svc } = harness({
      scheduler: {
        cancel: async () => {
          throw new Error('hatchet down');
        },
      },
    });
    const created = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: later() }),
      member,
    );
    await expect(svc.unschedule(created.id, member)).resolves.toMatchObject({
      status: 'draft',
    });
  });

  it('cancels the timer when a scheduled post is published now, and not for a draft', async () => {
    const { svc, scheduler } = harness();
    const draft = await svc.create(draftInput({ mode: 'draft' }), member);
    await svc.submit(draft.id, member);
    expect(scheduler.cancel).not.toHaveBeenCalled();
    const scheduled = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: later() }),
      member,
    );
    await expect(svc.submit(scheduled.id, member)).resolves.toMatchObject({
      status: 'published',
    });
    expect(scheduler.cancel).toHaveBeenCalledWith('discussion.post.publish', scheduled.id);
  });

  it('publishes a due post once through the conditional update, as its author with no actor', async () => {
    const { svc, calls, rows } = harness();
    const when = later();
    const created = await svc.create(draftInput({ mode: 'schedule', scheduledAt: when }), member);
    calls.length = 0;
    const now = new Date(when.getTime() + 1000);
    await svc.publishScheduled(ORG, created.id, now);
    await svc.publishScheduled(ORG, created.id, now);
    expect(rows[0]).toMatchObject({ status: 'published', publishedAt: now, scheduledAt: null });
    expect(calls).toEqual([
      [
        expect.objectContaining({
          type: 'discussion.post.published',
          metadata: { previousStatus: 'scheduled' },
        }),
      ],
    ]);
  });

  it('emits nothing when another firing moved the post between the read and the write', async () => {
    const { svc, calls, rows, repo } = harness();
    const when = later();
    const created = await svc.create(draftInput({ mode: 'schedule', scheduledAt: when }), member);
    calls.length = 0;
    const find = repo.findPost.bind(repo);
    vi.spyOn(repo, 'findPost').mockImplementationOnce(async (orgId, id) => {
      const post = await find(orgId, id);
      Object.assign(rows[0]!, { status: 'published', scheduledAt: null });
      return post;
    });
    await svc.publishScheduled(ORG, created.id, new Date(when.getTime() + 1000));
    expect(calls).toEqual([]);
  });

  it('sends a due member post to review where the space requires it', async () => {
    const { svc, calls, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const when = later();
    const created = await svc.create(draftInput({ mode: 'schedule', scheduledAt: when }), member);
    calls.length = 0;
    await svc.publishScheduled(ORG, created.id, new Date(when.getTime() + 1000));
    expect(calls).toEqual([
      [
        expect.objectContaining({
          type: 'discussion.post.updated',
          data: expect.objectContaining({ status: 'pending' }),
          metadata: { previousStatus: 'scheduled' },
        }),
      ],
    ]);
  });

  it('re-arms the timer instead of publishing when the post was moved later', async () => {
    const { svc, calls, rows, scheduler } = harness();
    const when = later();
    const created = await svc.create(draftInput({ mode: 'schedule', scheduledAt: when }), member);
    calls.length = 0;
    scheduler.at.mockClear();
    await svc.publishScheduled(ORG, created.id, new Date(when.getTime() - 1000));
    expect(rows[0]?.status).toBe('scheduled');
    expect(calls).toEqual([]);
    expect(scheduler.at).toHaveBeenCalledWith(
      'discussion.post.publish',
      when,
      created.id,
      payloadOf(created.id),
    );
  });

  it('reverts a due post to a draft when its author can no longer open the space', async () => {
    const { svc, calls, rows } = harness();
    const when = later();
    const created = await svc.create(draftInput({ mode: 'schedule', scheduledAt: when }), member);
    rows[0]!.orgUserId = outsider.id;
    calls.length = 0;
    await svc.publishScheduled(ORG, created.id, new Date(when.getTime() + 1000));
    expect(rows[0]).toMatchObject({ status: 'draft', scheduledAt: null, publishedAt: null });
    expect(calls).toEqual([
      [
        expect.objectContaining({
          type: 'discussion.post.updated',
          metadata: { previousStatus: 'scheduled' },
        }),
      ],
    ]);
  });

  it('reverts a due post to a draft when its topic no longer fits the space', async () => {
    const { svc, calls, rows, setSpaces } = harness();
    const when = later();
    setSpaces([space({ topics: [topic('top_1')] })]);
    const created = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: when, topicId: 'top_1' }),
      member,
    );
    setSpaces([space({ topics: [topic('top_2')] })]);
    calls.length = 0;
    await svc.publishScheduled(ORG, created.id, new Date(when.getTime() + 1000));
    expect(rows[0]?.status).toBe('draft');
    expect(calls[0]?.map((event) => event.type)).toEqual(['discussion.post.updated']);
  });

  it('does nothing for a post that was unscheduled or is gone', async () => {
    const { svc, calls, scheduler } = harness();
    const when = later();
    const created = await svc.create(draftInput({ mode: 'schedule', scheduledAt: when }), member);
    await svc.unschedule(created.id, member);
    calls.length = 0;
    scheduler.at.mockClear();
    await svc.publishScheduled(ORG, created.id, new Date(when.getTime() + 1000));
    await svc.publishScheduled(ORG, 'pst_missing', new Date(when.getTime() + 1000));
    expect(calls).toEqual([]);
    expect(scheduler.at).not.toHaveBeenCalled();
  });
});

describe('post body files', () => {
  const owned = (ids: string[]) => ({
    ownsUpload: async (_orgId: string, assetId: string) => ids.includes(assetId),
  });
  const asset = (_postId: string, id: string) => {
    const { kind, filename, size } = testUpload(id);
    return { url: signedLink(id), kind, filename, size };
  };

  it('describes each image, video and file the body shows', async () => {
    const { svc } = harness();
    const post = await svc.create(
      draftInput({
        body: '![](asset:ast_a) text ![](asset:ast_vid) [notes](asset:ast_pdf) ![](asset:ast_a)',
      }),
      member,
    );
    expect(post.assets).toEqual({
      ast_a: asset(post.id, 'ast_a'),
      ast_vid: asset(post.id, 'ast_vid'),
      ast_pdf: asset(post.id, 'ast_pdf'),
    });
    expect((await svc.create(draftInput(), member)).assets).toEqual({});
  });

  it('leaves out of the view a file that is no longer ready', async () => {
    const { svc } = harness({ images: { memberUploads: async () => [] } });
    const post = await svc.create(draftInput({ body: '![](asset:ast_a)' }), member);
    expect(post.assets).toEqual({});
  });

  it('refuses a body showing a file the author did not upload, and stores nothing', async () => {
    const { svc, rows } = harness({ images: owned(['ast_a']) });
    await expect(
      svc.create(draftInput({ body: '![](asset:ast_a) [theirs](asset:ast_theirs)' }), member),
    ).rejects.toThrow(NotFoundError);
    expect(rows).toEqual([]);
  });

  it('refuses a body showing more than 20 files', async () => {
    const ids = Array.from({ length: 21 }, (_, i) => `ast_${i}`);
    const { svc } = harness({ images: owned(ids) });
    const body = ids.map((id) => `![](asset:${id})`).join(' ');
    await expect(svc.create(draftInput({ body }), member)).rejects.toThrow(InvalidInputError);
    const fits = await svc.create(
      draftInput({
        body: ids
          .slice(1)
          .map((id) => `![](asset:${id})`)
          .join(' '),
      }),
      member,
    );
    expect(Object.keys(fits.assets)).toHaveLength(20);
  });

  it('checks the files of a new body on update, and leaves the stored body alone when one is refused', async () => {
    const ownsUpload = vi.fn(async (_orgId: string, assetId: string) => assetId !== 'ast_theirs');
    const { svc } = harness({ images: { ownsUpload } });
    const post = await svc.create(draftInput({ body: '![](asset:ast_a)' }), member);
    ownsUpload.mockClear();
    await svc.update(post.id, { title: 'Renamed' }, member);
    expect(ownsUpload).not.toHaveBeenCalled();
    await expect(svc.update(post.id, { body: '![](asset:ast_theirs)' }, member)).rejects.toThrow(
      NotFoundError,
    );
    expect((await svc.getPost(post.id, member)).body).toBe('![](asset:ast_a)');
    const updated = await svc.update(post.id, { body: '![](asset:ast_b)' }, member);
    expect(updated.assets).toEqual({ ast_b: asset(post.id, 'ast_b') });
  });

  it('links a file for whoever can read the post while its body shows it', async () => {
    const { svc } = harness();
    const post = await svc.create(draftInput({ body: '![](asset:ast_a)' }), member);
    expect((await svc.getPost(post.id, other)).assets).toEqual({ ast_a: asset(post.id, 'ast_a') });
    await expect(svc.getPost(post.id, outsider)).rejects.toThrow(NotFoundError);
    await svc.update(post.id, { body: 'No file now' }, member);
    expect((await svc.getPost(post.id, other)).assets).toEqual({});
    const draft = await svc.create(draftInput({ mode: 'draft', body: '![](asset:ast_a)' }), member);
    await expect(svc.getPost(draft.id, other)).rejects.toThrow(NotFoundError);
    expect((await svc.getPost(draft.id, member)).assets).toEqual({
      ast_a: asset(draft.id, 'ast_a'),
    });
  });

  it('opens images, video, audio and PDFs in place and makes any other file a download', async () => {
    const fileLinks = vi.fn(async (_orgId: string, files: readonly FileLinkRequest[]) =>
      Object.fromEntries(files.map(({ assetId }) => [assetId, signedLink(assetId)])),
    );
    const { svc } = harness({ images: { fileLinks } });
    await svc.create(
      draftInput({
        body: '![](asset:ast_a) ![](asset:ast_vid) [a](asset:ast_pdf) [b](asset:ast_zip)',
      }),
      member,
    );
    expect(fileLinks.mock.lastCall?.[1]).toEqual([
      { assetId: 'ast_a' },
      { assetId: 'ast_vid' },
      { assetId: 'ast_pdf' },
      { assetId: 'ast_zip', saveAs: 'ast_zip.file' },
    ]);
  });
});

describe('post mentions', () => {
  const later = () => new Date(Date.now() + 60 * 60_000);
  const mentionedIn = (event: NewDomainEvent | undefined) =>
    (event?.data as { mentionedOrgUserIds?: string[] } | undefined)?.mentionedOrgUserIds;
  const lastOf = (calls: NewDomainEvent[][], type: string) =>
    calls
      .flat()
      .filter((event) => event.type === type)
      .at(-1);

  it('keeps the people who can open the space from the title and body, once each', async () => {
    const { svc, calls, mentions } = harness();
    const post = await svc.create(
      draftInput({
        title: 'For <@ou_other>',
        body: 'Hi <@ou_mod>, <@ou_out> and <@ou_other> again; <@ou_staff',
      }),
      member,
    );
    expect(mentions.rows.map((row) => row.orgUserId)).toEqual([other.id, moderator.id]);
    expect(mentionedIn(lastOf(calls, 'discussion.post.published'))).toEqual([
      other.id,
      moderator.id,
    ]);
    expect(lastOf(calls, 'discussion.post.created')?.data).not.toHaveProperty(
      'mentionedOrgUserIds',
    );
    expect(post.mentions).toEqual([
      { orgUserId: other.id, name: 'First Last' },
      { orgUserId: moderator.id, name: 'First Last' },
    ]);
  });

  it('takes the body mentions from the body parser', async () => {
    const { svc, mentions } = harness({
      bodies: { parse: (body) => ({ text: body, mentions: [moderator.id], assetIds: [] }) },
    });
    await svc.create(draftInput({ title: 'For <@ou_other>', body: '`<@ou_out>`' }), member);
    expect(mentions.rows.map((row) => row.orgUserId)).toEqual([other.id, moderator.id]);
  });

  it('reads who can open the space before the transaction when a post with mentions lands', async () => {
    const { svc, escapes, setSpaces } = harness();
    const draft = await svc.create(draftInput({ mode: 'draft', body: '<@ou_other>' }), member);
    await svc.submit(draft.id, member);
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const pending = await svc.create(draftInput({ body: '<@ou_other>' }), member);
    await svc.approve(pending.id, null, moderator);
    expect(escapes).toEqual([]);
  });

  it('stores the mentions of a draft and carries them when the draft is submitted', async () => {
    const { svc, calls, closed } = harness();
    const draft = await svc.create(
      draftInput({ mode: 'draft', body: '<@ou_other> <@ou_mod>' }),
      member,
    );
    expect(lastOf(calls, 'discussion.post.published')).toBeUndefined();
    closed.add(moderator.id);
    await svc.submit(draft.id, member);
    expect(mentionedIn(lastOf(calls, 'discussion.post.published'))).toEqual([other.id]);
  });

  it('carries no one on an edit of a draft or a post in review', async () => {
    const { svc, calls, setSpaces, mentions } = harness();
    const draft = await svc.create(draftInput({ mode: 'draft' }), member);
    await svc.update(draft.id, { body: 'Now <@ou_other>' }, member);
    expect(mentionedIn(lastOf(calls, 'discussion.post.updated'))).toEqual([]);
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const pending = await svc.create(draftInput(), member);
    await svc.update(pending.id, { body: 'And <@ou_mod>' }, member);
    expect(mentionedIn(lastOf(calls, 'discussion.post.updated'))).toEqual([]);
    expect(mentions.rows.map((row) => [row.itemId, row.orgUserId])).toEqual([
      [draft.id, other.id],
      [pending.id, moderator.id],
    ]);
  });

  it('carries the mentions at approval, as the people who can open the space then', async () => {
    const { svc, calls, setSpaces, closed } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const pending = await svc.create(draftInput({ body: '<@ou_other> <@ou_staff>' }), member);
    expect(lastOf(calls, 'discussion.post.published')).toBeUndefined();
    expect(mentionedIn(lastOf(calls, 'discussion.post.created'))).toBeUndefined();
    closed.add(staff.id);
    await svc.approve(pending.id, null, moderator);
    expect(mentionedIn(lastOf(calls, 'discussion.post.published'))).toEqual([other.id]);
  });

  it('carries the mentions when the publish job publishes a scheduled post', async () => {
    const { svc, calls } = harness();
    const when = later();
    const created = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: when, body: 'cc <@ou_other>' }),
      member,
    );
    await svc.publishScheduled(ORG, created.id, new Date(when.getTime() + 1000));
    expect(mentionedIn(lastOf(calls, 'discussion.post.published'))).toEqual([other.id]);
  });

  it('carries only the newly mentioned on an edit of a published post', async () => {
    const { svc, calls, mentions } = harness();
    const post = await svc.create(draftInput({ body: 'Hi <@ou_other>' }), member);
    await svc.update(post.id, { body: 'Hi <@ou_other> and <@ou_mod>' }, member);
    expect(mentionedIn(lastOf(calls, 'discussion.post.updated'))).toEqual([moderator.id]);
    await svc.update(post.id, { body: 'Hi <@ou_mod>' }, member);
    expect(mentionedIn(lastOf(calls, 'discussion.post.updated'))).toEqual([]);
    expect(mentions.rows.map((row) => row.orgUserId)).toEqual([moderator.id]);
    await svc.update(post.id, { body: 'Hi <@ou_mod> and <@ou_other>' }, member);
    expect(mentionedIn(lastOf(calls, 'discussion.post.updated'))).toEqual([other.id]);
    await svc.pin(post.id, moderator);
    expect(mentionedIn(lastOf(calls, 'discussion.post.updated'))).toEqual([]);
  });

  it('keeps the first mention time of someone still mentioned after an edit', async () => {
    const { svc, mentions } = harness();
    const post = await svc.create(draftInput({ body: 'Hi <@ou_other>' }), member);
    const first = mentions.rows[0]!.createdAt;
    await svc.update(post.id, { title: 'New <@ou_mod>' }, member);
    expect(mentions.rows.find((row) => row.orgUserId === other.id)?.createdAt).toBe(first);
  });

  it('publishes a restored post again as a restore, mentioning no one', async () => {
    const { svc, calls, mentions } = harness();
    const post = await svc.create(draftInput({ body: 'cc <@ou_other>' }), member);
    await svc.remove(post.id, null, moderator);
    await svc.restore(post.id, null, moderator);
    expect(calls.at(-1)?.map((event) => event.type)).toEqual(['discussion.post.published']);
    expect(lastOf(calls, 'discussion.post.published')).toMatchObject({
      data: { id: post.id, status: 'published', mentionedOrgUserIds: [] },
      metadata: { actorId: moderator.id, previousStatus: 'removed' },
    });
    expect(mentions.rows.map((row) => row.orgUserId)).toEqual([other.id]);
  });
});

describe('post reaction events', () => {
  it('announces only a person’s first reaction to a post', async () => {
    const { svc, calls } = harness();
    const post = await svc.create(draftInput(), member);
    calls.length = 0;
    await svc.setReaction(post.id, '👍', other);
    expect(calls).toEqual([
      [
        expect.objectContaining({
          type: 'discussion.post.reaction.added',
          data: {
            postId: post.id,
            spaceId: 'spc_1',
            communityId: 'cmy_1',
            orgUserId: other.id,
            reaction: '👍',
          },
          metadata: { actorId: other.id },
        }),
      ],
    ]);
    await svc.setReaction(post.id, '🎉', other);
    await svc.setReaction(post.id, null, other);
    await svc.setReaction(post.id, null, moderator);
    expect(calls).toHaveLength(1);
    await svc.setReaction(post.id, '🎉', moderator);
    expect(calls.flat().map((event) => event.type)).toEqual([
      'discussion.post.reaction.added',
      'discussion.post.reaction.added',
    ]);
  });
});

describe('post moderation on permissions', () => {
  const review = () =>
    space({ settings: { comments: true, reactions: true, requireReview: true } });

  type Act = (svc: PostServiceImpl, postId: string, actor: Actor) => Promise<unknown>;
  const acts: [string, Act][] = [
    ['approve', (svc, id, actor) => svc.approve(id, null, actor)],
    ['remove', (svc, id, actor) => svc.remove(id, null, actor)],
    ['pin', (svc, id, actor) => svc.pin(id, actor)],
    ['unpin', (svc, id, actor) => svc.unpin(id, actor)],
    ['closeComments', (svc, id, actor) => svc.closeComments(id, actor)],
    ['openComments', (svc, id, actor) => svc.openComments(id, actor)],
    ['setReactions', (svc, id, actor) => svc.setReactions(id, false, actor)],
    ['resolveFlags', (svc, id, actor) => svc.resolveFlags(id, 'dismissed', null, actor)],
  ];

  it.each(acts)('%s passes with communities:moderate on the post’s community', async (_, act) => {
    const { svc, setSpaces } = harness();
    setSpaces([review()]);
    const post = await svc.create(draftInput(), member);
    await expect(act(svc, post.id, moderator)).resolves.not.toThrow();
  });

  it.each(acts)('%s is refused to a moderator of another community', async (_, act) => {
    const { svc, setSpaces } = harness();
    setSpaces([review()]);
    const post = await svc.create(draftInput(), member);
    const published = await svc.approve(post.id, null, moderator);
    await expect(act(svc, published.id, elsewhere)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it.each(acts)('%s is refused to a person who holds no permission', async (_, act) => {
    const { svc } = harness();
    const post = await svc.create(draftInput(), other);
    await expect(act(svc, post.id, member)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('restores a removed post only for a moderator of its community', async () => {
    const { svc } = harness();
    const post = await svc.create(draftInput(), member);
    await svc.remove(post.id, null, moderator);
    await expect(svc.restore(post.id, null, member)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.restore(post.id, null, elsewhere)).rejects.toBeInstanceOf(NotFoundError);
    await expect(svc.restore(post.id, null, moderator)).resolves.toMatchObject({
      status: 'published',
    });
  });

  it('opens the moderation queue only with communities:moderate on the community', async () => {
    const { svc } = harness();
    await expect(svc.moderationQueue('cmy_1', 'spc_1', moderator)).resolves.toMatchObject({
      pending: [],
    });
    await expect(svc.moderationQueue('cmy_1', 'spc_1', elsewhere)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(svc.moderationQueue('cmy_1', 'spc_1', member)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('shows pending and removed posts only to a moderator of the community', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([review()]);
    const pending = await svc.create(draftInput(), member);
    await expect(svc.getPost(pending.id, moderator)).resolves.toMatchObject({
      status: 'pending',
    });
    await expect(svc.getPost(pending.id, elsewhere)).rejects.toBeInstanceOf(NotFoundError);
    await expect(svc.getPost(pending.id, other)).rejects.toBeInstanceOf(NotFoundError);
    await svc.remove(pending.id, null, moderator);
    await expect(svc.getPost(pending.id, moderator)).resolves.toMatchObject({
      status: 'removed',
    });
    await expect(svc.getPost(pending.id, elsewhere)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('re-runs review on restore with the author’s permissions on the community', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([review()]);
    const byMember = await svc.create(draftInput(), member);
    await svc.approve(byMember.id, null, moderator);
    await svc.remove(byMember.id, null, moderator);
    expect((await svc.restore(byMember.id, null, moderator)).status).toBe('pending');

    const byElsewhere = await svc.create(draftInput(), elsewhere);
    await svc.approve(byElsewhere.id, null, moderator);
    await svc.remove(byElsewhere.id, null, moderator);
    expect((await svc.restore(byElsewhere.id, null, moderator)).status).toBe('pending');

    const byModerator = await svc.create(draftInput(), moderator);
    await svc.remove(byModerator.id, null, moderator);
    expect((await svc.restore(byModerator.id, null, staff)).status).toBe('published');
  });

  it('publishes a due post as its author, skipping review when the author moderates there', async () => {
    const { svc, rows, setSpaces } = harness();
    setSpaces([review()]);
    const when = new Date(Date.now() + 60 * 60_000);
    const created = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: when }),
      moderator,
    );
    await svc.publishScheduled(ORG, created.id, new Date(when.getTime() + 1000));
    expect(rows.find((row) => row.id === created.id)?.status).toBe('published');
  });

  it('returns a due post to draft when its author is no longer an active member', async () => {
    const { svc, rows, calls } = harness({ gone: [member.id] });
    const when = new Date(Date.now() + 60 * 60_000);
    const created = await svc.create(draftInput({ mode: 'schedule', scheduledAt: when }), member);
    calls.length = 0;
    await svc.publishScheduled(ORG, created.id, new Date(when.getTime() + 1000));
    expect(rows.find((row) => row.id === created.id)).toMatchObject({
      status: 'draft',
      scheduledAt: null,
    });
    expect(calls.flat().map((event) => event.type)).toEqual(['discussion.post.updated']);
  });

  it('badges a post author as team with the role name only in the community they moderate', async () => {
    const emma = actorWith({
      id: 'ou_emma',
      orgId: ORG,
      content: { cmy_1: ['communities:moderate'] },
      contentRoles: { cmy_1: MODERATOR_ROLE },
    });
    const { svc, setSpaces } = harness({ people: [...PEOPLE, emma] });
    const spring = await svc.create(draftInput(), emma);
    expect(spring.author).toMatchObject({ team: true, roleName: 'Moderator' });
    setSpaces([space({ id: 'spc_2', communityId: 'cmy_2' })]);
    const autumn = await svc.create(draftInput({ communityId: 'cmy_2', spaceId: 'spc_2' }), emma);
    expect(autumn.author).toMatchObject({ team: false, roleName: null });
    const byMember = await svc.create(
      draftInput({ communityId: 'cmy_2', spaceId: 'spc_2' }),
      member,
    );
    expect(byMember.author).toMatchObject({ team: false, roleName: null });
  });
});
