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
import type { SpaceAggregate } from '../content/index.js';
import type { BodyParser, NewDomainEvent, Scheduler } from '../shared/ports.js';
import { mentionTokens } from './mentions.js';
import { PostServiceImpl } from './posts.js';
import type { AssetFiles, MemberImageReader, MemberUploadReader } from '../assets/index.js';
import type {
  AuthorPermissionReader,
  CommunityAccess,
  CreatePostInput,
  DiscussionRepository,
  DiscussionUnitOfWork,
} from './ports.js';
import type { Post, PostFlag, Subscription } from '../types/index.js';
import { discussionRepository } from './testing.js';

function mentionStore() {
  const rows: { itemType: string; itemId: string; orgUserId: string; createdAt: Date }[] = [];
  const of = (itemType: string, itemId: string) =>
    rows.filter((row) => row.itemType === itemType && row.itemId === itemId);
  const repo = {
    async mentionsOfItem(_orgId, itemType, itemId) {
      return of(itemType, itemId).map((row) => row.orgUserId);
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

function space(over: Partial<SpaceAggregate> = {}): SpaceAggregate {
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

function readPost(svc: PostServiceImpl, postId: string, actor: Actor): Promise<Post> {
  return svc.visible(postId, actor).then((found) => found.post);
}

function topic(id: string) {
  return { orgId: ORG, id, spaceId: 'spc_1', name: id, seq: 0, createdAt: AT, updatedAt: AT };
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
  spaces?: SpaceAggregate[];
  people?: Actor[];
  gone?: string[];
  images?: Partial<
    MemberImageReader &
      Pick<MemberUploadReader, 'ownsUpload'> &
      Pick<AssetFiles, 'syncPublicImages'>
  >;
  scheduler?: Partial<Pick<Scheduler, 'at' | 'cancel'>>;
  bodies?: BodyParser;
  failAppendTypes?: readonly string[];
}) {
  const rows: Post[] = [];
  const closed = new Set<string>();
  const bookmarks: { postId: string; orgUserId: string }[] = [];
  const flags: PostFlag[] = [];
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
        (guard.dueBy !== undefined &&
          (post.scheduledAt === null || post.scheduledAt > guard.dueBy)) ||
        (guard.pinned !== undefined && post.pinned !== guard.pinned) ||
        (guard.commentsClosed !== undefined && post.commentsClosed !== guard.commentsClosed) ||
        (guard.reactionsEnabled !== undefined && post.reactionsEnabled !== guard.reactionsEnabled)
      ) {
        return null;
      }
      Object.assign(post, patch, { updatedAt: new Date() });
      return { ...post };
    },
    async deletePost(orgId, id, statuses) {
      const index = rows.findIndex(
        (row) => row.orgId === orgId && row.id === id && statuses.includes(row.status),
      );
      if (index < 0) {
        return false;
      }
      rows.splice(index, 1);
      return true;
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
    async insertPostFlag(_orgId, flag) {
      if (
        flags.some(
          (row) =>
            row.postId === flag.postId && row.orgUserId === flag.orgUserId && !row.resolvedAt,
        )
      ) {
        return null;
      }
      flags.push({ ...flag });
      return { ...flag };
    },
    async findOpenPostFlag(_orgId, postId, orgUserId) {
      const flag = flags.find(
        (row) => row.postId === postId && row.orgUserId === orgUserId && !row.resolvedAt,
      );
      return flag ? { ...flag } : null;
    },
    async resolvePostFlags(orgId, postId, resolved) {
      let count = 0;
      for (const flag of flags) {
        if (flag.orgId === orgId && flag.postId === postId && !flag.resolvedAt) {
          flag.resolvedAt = resolved.resolvedAt;
          flag.resolvedBy = resolved.resolvedBy;
          flag.resolution = resolved.resolution;
          count += 1;
        }
      }
      return count;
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

  const mentions = mentionStore();
  const subscriptions = subscriptionStore();
  const discussion = discussionRepository(repo, mentions.repo, subscriptions.repo);
  const tx = { open: false };
  const escapes: string[] = [];
  const uow: DiscussionUnitOfWork = {
    run: async (fn) => {
      tx.open = true;
      const saved = {
        rows: rows.map((row) => ({ ...row })),
        flags: flags.map((flag) => ({ ...flag })),
      };
      const pending: NewDomainEvent[][] = [];
      try {
        const result = await fn({
          discussion,
          outbox: {
            async append(events: NewDomainEvent[]) {
              if (events.some((event) => options?.failAppendTypes?.includes(event.type))) {
                throw new Error('outbox failed');
              }
              pending.push(events);
            },
          },
        });
        calls.push(...pending);
        return result;
      } catch (err) {
        rows.splice(0, rows.length, ...saved.rows);
        flags.splice(0, flags.length, ...saved.flags);
        throw err;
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
      async lookupSpace(orgId, spaceId) {
        return current.find((item) => item.orgId === orgId && item.id === spaceId) ?? null;
      },
    },
    authors,
    images: {
      ownsImage: async () => true,
      ownsUpload: async () => true,
      ...options?.images,
      syncPublicImages,
    },
    bodies: options?.bodies ?? testBodies,
    uow,
    scheduler,
  });

  return {
    svc,
    escapes,
    repo,
    scheduler,
    syncPublicImages,
    rows,
    flags,
    reactions,
    commentRows,
    calls,
    subscriptions,
    mentions,
    closed,
    setSpaces(next: SpaceAggregate[]) {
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
    const expected = await message(readPost(svc, 'pst_missing', member));
    for (const run of [
      readPost(svc, created.id, outsider),
      svc.setReaction(created.id, '👍', outsider),
      svc.bookmark(created.id, outsider),
      svc.flag(created.id, 'spam', outsider),
      svc.remove(created.id, outsider),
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
    await expect(svc.approve(created.id, member)).rejects.toBeInstanceOf(ForbiddenError);
    const approved = await svc.approve(created.id, moderator);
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
    await expect(svc.remove(created.id, other)).rejects.toBeInstanceOf(ForbiddenError);
    const removed = await svc.remove(created.id, member);
    expect(removed?.status).toBe('removed');
    expect(removed?.removedBy).toBe(member.id);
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
    await svc.remove(created.id, moderator);
    expect(flags[0]).toMatchObject({ resolution: 'removed', resolvedBy: moderator.id });
  });

  it('emits discussion.post.flags.resolved when flags are dismissed or the post is removed', async () => {
    const { svc, calls } = harness();
    const created = await svc.create(draftInput(), member);
    await svc.flag(created.id, 'spam', other);
    await svc.resolveFlags(created.id, 'dismissed', moderator);
    await svc.resolveFlags(created.id, 'dismissed', moderator);
    const second = await svc.create(draftInput(), member);
    await svc.flag(second.id, 'spam', other);
    await svc.remove(second.id, moderator);
    const resolved = calls
      .flat()
      .filter((event) => event.type === 'discussion.post.flags.resolved');
    expect(resolved.map((event) => event.data)).toEqual([
      {
        postId: created.id,
        spaceId: created.spaceId,
        communityId: created.communityId,
        resolution: 'dismissed',
        resolvedBy: moderator.id,
        resolvedAt: expect.any(Date),
      },
      {
        postId: second.id,
        spaceId: second.spaceId,
        communityId: second.communityId,
        resolution: 'removed',
        resolvedBy: moderator.id,
        resolvedAt: expect.any(Date),
      },
    ]);
  });

  it('leaves the flags open and the post up when the resolution event cannot be saved', async () => {
    const { svc, flags, calls } = harness({
      failAppendTypes: ['discussion.post.flags.resolved'],
    });
    const created = await svc.create(draftInput(), member);
    await svc.flag(created.id, 'spam', other);
    await expect(svc.resolveFlags(created.id, 'dismissed', moderator)).rejects.toThrow(
      'outbox failed',
    );
    await expect(svc.remove(created.id, moderator)).rejects.toThrow('outbox failed');
    expect(flags[0]).toMatchObject({ resolvedAt: null, resolution: null });
    expect((await svc.find(created.orgId, created.id))?.status).toBe('published');
    expect(calls.flat().some((event) => event.type === 'discussion.post.flags.resolved')).toBe(
      false,
    );
  });

  it('deletes the author’s draft and scheduled post for good, cancels the timer and emits nothing', async () => {
    const { svc, calls, rows, scheduler } = harness();
    const draft = await svc.create(draftInput({ mode: 'draft' }), member);
    const scheduled = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: new Date(Date.now() + 24 * 60 * 60_000) }),
      member,
    );
    calls.length = 0;
    await expect(svc.remove(draft.id, member)).resolves.toBeNull();
    expect(scheduler.cancel).not.toHaveBeenCalled();
    await expect(svc.remove(scheduled.id, member)).resolves.toBeNull();
    expect(scheduler.cancel).toHaveBeenCalledWith('discussion.post.publish', scheduled.id);
    expect(rows).toHaveLength(0);
    expect(calls).toHaveLength(0);
    await expect(svc.remove(draft.id, member)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('lets no one but the author delete a draft or scheduled post', async () => {
    const { svc, rows } = harness();
    const draft = await svc.create(draftInput({ mode: 'draft' }), member);
    const scheduled = await svc.create(
      draftInput({ mode: 'schedule', scheduledAt: new Date(Date.now() + 24 * 60 * 60_000) }),
      member,
    );
    for (const actor of [other, moderator, staff]) {
      await expect(svc.remove(draft.id, actor)).rejects.toBeInstanceOf(NotFoundError);
      await expect(svc.remove(scheduled.id, actor)).rejects.toBeInstanceOf(NotFoundError);
    }
    expect(rows).toHaveLength(2);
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

  it('restores a removed post to published', async () => {
    const { svc } = harness();
    const created = await svc.create(draftInput(), member);
    await svc.remove(created.id, member);
    const restored = await svc.restore(created.id, staff);
    expect(restored.status).toBe('published');
    expect(restored.removedBy).toBeNull();
    expect(restored.publishedAt).toBeInstanceOf(Date);
  });

  it('keeps the original publish time when a removed post is restored', async () => {
    const { svc } = harness();
    const created = await svc.create(draftInput(), member);
    await svc.remove(created.id, member);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const restored = await svc.restore(created.id, staff);
    expect(restored.status).toBe('published');
    expect(restored.publishedAt).toEqual(created.publishedAt);
  });

  it('restores a member post to review when the space requires it', async () => {
    const { svc, calls, setSpaces } = harness();
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const created = await svc.create(draftInput(), member);
    await svc.remove(created.id, member);
    const restored = await svc.restore(created.id, moderator);
    expect(restored.status).toBe('pending');
    expect(restored.publishedAt).toBeNull();
    expect(calls.at(-1)?.[0]).toMatchObject({
      type: 'discussion.post.updated',
      metadata: { actorId: moderator.id, previousStatus: 'removed' },
    });
    const staffPost = await svc.create(draftInput({ title: 'Staff' }), staff);
    await svc.remove(staffPost.id, staff);
    const staffRestored = await svc.restore(staffPost.id, moderator);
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

  it('removes, restores and approves a post once when two moderators act at the same time', async () => {
    const { svc, calls, setSpaces } = harness();
    const created = await svc.create(draftInput(), member);
    const before = calls.length;
    const removals = await Promise.allSettled([
      svc.remove(created.id, moderator),
      svc.remove(created.id, staff),
    ]);
    expect(removals.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(removals.find((result) => result.status === 'rejected')).toMatchObject({
      reason: expect.any(ConflictError),
    });
    const restores = await Promise.allSettled([
      svc.restore(created.id, moderator),
      svc.restore(created.id, staff),
    ]);
    expect(restores.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const pending = await svc.create(draftInput({ title: 'Held' }), member);
    const approvals = await Promise.allSettled([
      svc.approve(pending.id, moderator),
      svc.approve(pending.id, staff),
    ]);
    expect(approvals.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(
      calls
        .slice(before)
        .flat()
        .map((event) => event.type),
    ).toEqual([
      'discussion.post.removed',
      'discussion.post.published',
      'discussion.post.created',
      'discussion.post.published',
    ]);
  });

  it('pins and closes comments once when two moderators act at the same time', async () => {
    const { svc, calls } = harness();
    const created = await svc.create(draftInput(), member);
    const before = calls.length;
    const pins = await Promise.all([svc.pin(created.id, moderator), svc.pin(created.id, staff)]);
    expect(pins.every((post) => post.pinned)).toBe(true);
    const closes = await Promise.all([
      svc.closeComments(created.id, moderator),
      svc.closeComments(created.id, staff),
    ]);
    expect(closes.every((post) => post.commentsClosed)).toBe(true);
    expect(
      calls
        .slice(before)
        .flat()
        .map((event) => event.type),
    ).toEqual(['discussion.post.updated', 'discussion.post.updated']);
  });

  it('hides drafts from other members', async () => {
    const { svc } = harness();
    const draft = await svc.create(draftInput({ mode: 'draft', title: 'Draft' }), member);
    await expect(readPost(svc, draft.id, other)).rejects.toBeInstanceOf(NotFoundError);
    await expect(readPost(svc, draft.id, member)).resolves.toMatchObject({ title: 'Draft' });
  });

  it('flags a visible post once and lets a moderator resolve the flag', async () => {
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
    await expect(svc.resolveFlags(created.id, 'dismissed', other)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await svc.resolveFlags(created.id, 'dismissed', moderator);
    expect(
      calls
        .slice(before)
        .flat()
        .map((event) => event.type),
    ).toEqual(['discussion.post.flags.resolved']);
    expect(flags.find((flag) => flag.id === flagged.id)?.resolution).toBe('dismissed');
  });

  it('takes a new report after the earlier one was dismissed or the post was restored', async () => {
    const { svc, calls, flags } = harness();
    const created = await svc.create(draftInput(), member);
    const first = await svc.flag(created.id, 'spam', other);
    await svc.resolveFlags(created.id, 'dismissed', moderator);
    const before = calls.length;
    const second = await svc.flag(created.id, 'still spam', other);
    expect(second.id).not.toBe(first.id);
    expect(second).toMatchObject({ reason: 'still spam', resolvedAt: null });
    expect(
      calls
        .slice(before)
        .flat()
        .map((event) => event.type),
    ).toEqual(['discussion.post.reported']);
    await svc.remove(created.id, moderator);
    await svc.restore(created.id, moderator);
    const third = await svc.flag(created.id, 'back again', other);
    expect(flags.map((flag) => [flag.id, flag.resolution])).toEqual([
      [first.id, 'dismissed'],
      [second.id, 'removed'],
      [third.id, null],
    ]);
  });

  it('refuses a reaction when reactions are off', async () => {
    const { svc, setSpaces, reactions } = harness();
    setSpaces([space({ settings: { comments: true, reactions: false, requireReview: false } })]);
    const created = await svc.create(draftInput(), member);
    await expect(svc.setReaction(created.id, '👍', other)).rejects.toBeInstanceOf(ForbiddenError);
    await svc.setReactions(created.id, true, moderator);
    await svc.setReaction(created.id, '👍', other);
    expect(reactions).toEqual([{ postId: created.id, orgUserId: other.id, emoji: '👍' }]);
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
      await expect(readPost(svc, draft.id, reader)).rejects.toBeInstanceOf(NotFoundError);
      await expect(readPost(svc, scheduled.id, reader)).rejects.toBeInstanceOf(NotFoundError);
      await expect(svc.pin(draft.id, reader)).rejects.toBeInstanceOf(NotFoundError);
    }
    setSpaces([space({ settings: { comments: true, reactions: true, requireReview: true } })]);
    const pending = await svc.create(draftInput(), member);
    await expect(readPost(svc, pending.id, moderator)).resolves.toMatchObject({
      status: 'pending',
    });
    await svc.remove(pending.id, moderator);
    await expect(readPost(svc, pending.id, staff)).resolves.toMatchObject({
      status: 'removed',
    });
  });

  it('refuses a space of another community on create', async () => {
    const { svc, calls } = harness();
    await expect(
      svc.create(draftInput({ communityId: 'cmy_other' }), member),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(calls).toHaveLength(0);
  });

  it('publishes the cover when a post is published and withdraws it when the post is removed', async () => {
    const { svc, syncPublicImages } = harness();
    const draft = await svc.create(
      draftInput({ mode: 'draft', coverAssetId: 'ast_cover' }),
      member,
    );
    await svc.submit(draft.id, member);
    await svc.remove(draft.id, member);
    expect(syncPublicImages.mock.calls).toEqual([
      [ORG, draft.id, []],
      [ORG, draft.id, ['ast_cover']],
      [ORG, draft.id, []],
    ]);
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
    await expect(
      svc.create(
        draftInput({
          body: ids
            .slice(1)
            .map((id) => `![](asset:${id})`)
            .join(' '),
        }),
        member,
      ),
    ).resolves.toMatchObject({ status: 'published' });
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
    expect((await readPost(svc, post.id, member)).body).toBe('![](asset:ast_a)');
    const updated = await svc.update(post.id, { body: '![](asset:ast_b)' }, member);
    expect(updated.body).toBe('![](asset:ast_b)');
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
    await svc.create(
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
    await svc.approve(pending.id, moderator);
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
    await svc.approve(pending.id, moderator);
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
    await svc.remove(post.id, moderator);
    await svc.restore(post.id, moderator);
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
    ['approve', (svc, id, actor) => svc.approve(id, actor)],
    ['remove', (svc, id, actor) => svc.remove(id, actor)],
    ['pin', (svc, id, actor) => svc.pin(id, actor)],
    ['unpin', (svc, id, actor) => svc.unpin(id, actor)],
    ['closeComments', (svc, id, actor) => svc.closeComments(id, actor)],
    ['openComments', (svc, id, actor) => svc.openComments(id, actor)],
    ['setReactions', (svc, id, actor) => svc.setReactions(id, false, actor)],
    ['resolveFlags', (svc, id, actor) => svc.resolveFlags(id, 'dismissed', actor)],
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
    const published = await svc.approve(post.id, moderator);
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
    await svc.remove(post.id, moderator);
    await expect(svc.restore(post.id, member)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.restore(post.id, elsewhere)).rejects.toBeInstanceOf(NotFoundError);
    await expect(svc.restore(post.id, moderator)).resolves.toMatchObject({
      status: 'published',
    });
  });

  it('shows pending and removed posts only to a moderator of the community', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([review()]);
    const pending = await svc.create(draftInput(), member);
    await expect(readPost(svc, pending.id, moderator)).resolves.toMatchObject({
      status: 'pending',
    });
    await expect(readPost(svc, pending.id, elsewhere)).rejects.toBeInstanceOf(NotFoundError);
    await expect(readPost(svc, pending.id, other)).rejects.toBeInstanceOf(NotFoundError);
    await svc.remove(pending.id, moderator);
    await expect(readPost(svc, pending.id, moderator)).resolves.toMatchObject({
      status: 'removed',
    });
    await expect(readPost(svc, pending.id, elsewhere)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('re-runs review on restore with the author’s permissions on the community', async () => {
    const { svc, setSpaces } = harness();
    setSpaces([review()]);
    const byMember = await svc.create(draftInput(), member);
    await svc.approve(byMember.id, moderator);
    await svc.remove(byMember.id, moderator);
    expect((await svc.restore(byMember.id, moderator)).status).toBe('pending');

    const byElsewhere = await svc.create(draftInput(), elsewhere);
    await svc.approve(byElsewhere.id, moderator);
    await svc.remove(byElsewhere.id, moderator);
    expect((await svc.restore(byElsewhere.id, moderator)).status).toBe('pending');

    const byModerator = await svc.create(draftInput(), moderator);
    await svc.remove(byModerator.id, moderator);
    expect((await svc.restore(byModerator.id, staff)).status).toBe('published');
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
});
