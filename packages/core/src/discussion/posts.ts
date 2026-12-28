import { genId } from '../shared/id.js';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
  UnavailableError,
} from '../shared/errors.js';
import type { BodyParser, Logger, Scheduler } from '../shared/ports.js';
import { noopLogger } from '../shared/logger.js';
import type { SpaceAggregate } from '../content/index.js';
import type { AssetFiles, MemberImageReader, MemberUploadReader } from '../assets/index.js';
import type { Post, PostFlag, PostFlagResolution, PostStatus } from '../types/index.js';
import type { Actor, EffectivePermissions } from '../shared/actor.js';
import type { NewDiscussionEvent } from './events.js';
import { discussionEvents } from './events.js';
import { POST_PUBLISH_JOB } from './jobs.js';
import { keepAllowed, mentionTokens } from './mentions.js';
import { MODERATOR_STATUSES, READER_STATUSES } from './post-visibility.js';
import { skipsReview } from './rules.js';
import type {
  AuthorPermissionReader,
  CommunityAccess,
  CreatePostInput,
  PostPatch,
  DiscussionRepository,
  PostService,
  DiscussionUnitOfWork,
  SpaceReader,
  UpdatePostInput,
  PublishedPost,
} from './ports.js';
import type { ReactionEmoji } from './types.js';

export type PostServiceParams = {
  repo: DiscussionRepository;
  access: CommunityAccess;
  content: Pick<SpaceReader, 'lookupSpace'>;
  authors: AuthorPermissionReader;
  images: MemberImageReader &
    Pick<MemberUploadReader, 'ownsUpload'> &
    Pick<AssetFiles, 'syncPublicImages'>;
  bodies: BodyParser;
  uow: DiscussionUnitOfWork;
  scheduler: Pick<Scheduler, 'at' | 'cancel'>;
  logger?: Logger;
};

type EventMeta = { actorId?: string; previousStatus?: PostStatus | null };

const MAX_BODY_ASSETS = 20;
const UNPUBLISHED: readonly PostStatus[] = ['draft', 'scheduled'];
const DRAFT = {
  status: 'draft' as const,
  scheduledAt: null,
  publishedAt: null,
  removedBy: null,
};

export class PostServiceImpl implements PostService {
  private readonly repo: DiscussionRepository;
  private readonly access: CommunityAccess;
  private readonly content: Pick<SpaceReader, 'lookupSpace'>;
  private readonly authors: AuthorPermissionReader;
  private readonly images: MemberImageReader &
    Pick<MemberUploadReader, 'ownsUpload'> &
    Pick<AssetFiles, 'syncPublicImages'>;
  private readonly bodies: BodyParser;
  private readonly uow: DiscussionUnitOfWork;
  private readonly scheduler: Pick<Scheduler, 'at' | 'cancel'>;
  private readonly logger: Logger;

  constructor(params: PostServiceParams) {
    this.repo = params.repo;
    this.access = params.access;
    this.content = params.content;
    this.authors = params.authors;
    this.images = params.images;
    this.bodies = params.bodies;
    this.uow = params.uow;
    this.scheduler = params.scheduler;
    this.logger = params.logger ?? noopLogger;
  }

  publishedBetween(
    orgId: string,
    communityId: string,
    from: Date,
    to: Date,
  ): Promise<PublishedPost[]> {
    return this.repo.publishedPostsBetween(orgId, communityId, from, to);
  }

  topicsInUse(orgId: string, spaceId: string, topicIds: string[]): Promise<string[]> {
    return this.repo.topicsInUse(orgId, spaceId, topicIds);
  }

  async create(input: CreatePostInput, actor: Actor): Promise<Post> {
    const orgId = actor.orgId;
    const space = await this.requireOpen(actor, input.spaceId, input.communityId);
    await this.requireOwnedImage(orgId, actor.id, input.coverAssetId);
    const parsed = this.bodies.parse(input.body);
    await this.requireBodyAssets(orgId, actor.id, parsed.assetIds);
    this.assertTopic(space, input.topicId);
    const now = new Date();
    const landing = this.initial(input, space, actor, now);
    const post: Post = {
      orgId,
      id: genId('post'),
      communityId: space.communityId,
      spaceId: space.id,
      orgUserId: actor.id,
      topicId: input.topicId,
      title: input.title,
      body: input.body,
      extra: input.extra,
      coverAssetId: input.coverAssetId,
      pinned: false,
      commentsClosed: null,
      reactionsEnabled: null,
      createdAt: now,
      updatedAt: now,
      ...landing,
    };
    const mentioned = await this.mentionable(orgId, space.id, post.title, parsed.mentions);
    const saved = await this.uow.run(async ({ discussion, outbox }) => {
      const created = await discussion.insertPost(orgId, post);
      await discussion.syncMentions(orgId, 'post', created.id, mentioned, now);
      const events: NewDiscussionEvent[] = [
        discussionEvents.postCreated.make({
          orgId,
          data: created,
          metadata: this.meta(actor, created.status === 'pending' ? null : undefined),
        }),
      ];
      if (created.status === 'published') {
        events.push(this.published(orgId, created, this.meta(actor, null), mentioned));
      }
      await outbox.append(events);
      return created;
    });
    this.logger.info('post created', {
      orgId,
      postId: saved.id,
      status: saved.status,
      actorId: actor.id,
    });
    if (saved.status === 'scheduled') {
      await this.arm(orgId, actor, saved, null);
    }
    await this.syncCover(saved);
    return saved;
  }

  async update(postId: string, patch: UpdatePostInput, actor: Actor): Promise<Post> {
    const orgId = actor.orgId;
    const { post, space } = await this.loadVisible(actor, postId);
    this.assertAuthor(actor, post);
    if (post.status === 'removed') {
      throw new ConflictError('This post was removed');
    }
    if (patch.topicId !== undefined) {
      this.assertTopic(space, patch.topicId);
    }
    if (typeof patch.coverAssetId === 'string') {
      await this.requireOwnedImage(orgId, actor.id, patch.coverAssetId);
    }
    const parsed = this.bodies.parse(patch.body ?? post.body);
    if (patch.body !== undefined) {
      await this.requireBodyAssets(orgId, actor.id, parsed.assetIds);
    }
    if (!this.patchChanges(post, patch)) {
      return post;
    }
    const retext = patch.title !== undefined || patch.body !== undefined;
    const candidates = retext
      ? await this.mentionable(orgId, post.spaceId, patch.title ?? post.title, parsed.mentions)
      : [];
    const updated = await this.uow.run(async ({ discussion, outbox }) => {
      const next = await this.mustUpdate(discussion, orgId, postId, patch);
      const added = retext
        ? await discussion.syncMentions(orgId, 'post', postId, candidates, new Date())
        : [];
      await outbox.append([
        this.updated(
          orgId,
          next,
          this.meta(actor, next.status === 'pending' ? post.status : undefined),
          next.status === 'published' ? keepAllowed(candidates, added) : [],
        ),
      ]);
      return next;
    });
    this.logger.info('post updated', {
      orgId,
      postId,
      fields: Object.keys(patch),
      actorId: actor.id,
    });
    await this.syncCover(updated);
    return updated;
  }

  async submit(postId: string, actor: Actor): Promise<Post> {
    const orgId = actor.orgId;
    const { post, space } = await this.loadVisible(actor, postId);
    this.assertAuthor(actor, post);
    if (post.status !== 'draft' && post.status !== 'scheduled') {
      throw new ConflictError('This post cannot be submitted');
    }
    this.assertTopic(space, post.topicId);
    const saved = await this.commitSubmission(
      orgId,
      post,
      space,
      skipsReview(actor.permissions, { communityId: post.communityId }),
      actor,
      new Date(),
    );
    this.logger.info('post submitted', { orgId, postId, status: saved.status, actorId: actor.id });
    if (post.status === 'scheduled') {
      await this.disarm(orgId, postId);
    }
    await this.syncCover(saved);
    return saved;
  }

  async schedule(postId: string, scheduledAt: Date, actor: Actor): Promise<Post> {
    const orgId = actor.orgId;
    const { post } = await this.loadVisible(actor, postId);
    this.assertAuthor(actor, post);
    if (post.status === 'published' || post.status === 'removed' || post.status === 'pending') {
      throw new ConflictError('This post cannot be scheduled');
    }
    if (scheduledAt <= new Date()) {
      throw new InvalidInputError('A scheduled time must be in the future');
    }
    const updated = await this.uow.run(async ({ discussion, outbox }) => {
      const next = await discussion.updatePostIf(
        orgId,
        postId,
        { status: post.status },
        { status: 'scheduled', scheduledAt, publishedAt: null, removedBy: null },
      );
      if (!next) {
        throw new ConflictError('This post cannot be scheduled');
      }
      await outbox.append([this.updated(orgId, next, this.meta(actor, post.status))]);
      return next;
    });
    this.logger.info('post scheduled', {
      orgId,
      postId,
      scheduledAt: scheduledAt.toISOString(),
      actorId: actor.id,
    });
    await this.arm(orgId, actor, updated, post.status === 'scheduled' ? post.scheduledAt : null);
    await this.syncCover(updated);
    return updated;
  }

  async unschedule(postId: string, actor: Actor): Promise<Post> {
    const orgId = actor.orgId;
    const { post } = await this.loadVisible(actor, postId);
    this.assertAuthor(actor, post);
    if (post.status !== 'scheduled') {
      throw new ConflictError('This post is not scheduled');
    }
    const updated = await this.uow.run(async ({ discussion, outbox }) => {
      const next = await discussion.updatePostIf(orgId, postId, { status: 'scheduled' }, DRAFT);
      if (!next) {
        throw new ConflictError('This post is not scheduled');
      }
      await outbox.append([this.updated(orgId, next, this.meta(actor, post.status))]);
      return next;
    });
    this.logger.info('post unscheduled', { orgId, postId, actorId: actor.id });
    await this.disarm(orgId, postId);
    await this.syncCover(updated);
    return updated;
  }

  async publishScheduled(orgId: string, postId: string, now: Date): Promise<void> {
    const post = await this.repo.findPost(orgId, postId);
    if (!post || post.status !== 'scheduled' || post.scheduledAt === null) {
      this.logger.debug('scheduled post no longer scheduled', { orgId, postId });
      return;
    }
    if (post.scheduledAt > now) {
      await this.scheduler.at(POST_PUBLISH_JOB, post.scheduledAt, postId, { orgId, postId });
      this.logger.info('scheduled post timer moved', {
        orgId,
        postId,
        scheduledAt: post.scheduledAt.toISOString(),
      });
      return;
    }
    const space = await this.content.lookupSpace(orgId, post.spaceId);
    if (!space) {
      this.logger.error('scheduled post has no space', { orgId, postId, spaceId: post.spaceId });
      return;
    }
    const author = post.orgUserId ? await this.authors.actorFor(orgId, post.orgUserId) : null;
    const refused = author === null || !(await this.submittable(post, space, author));
    const patch =
      author === null || refused
        ? DRAFT
        : this.submissionOf(
            space.settings.requireReview,
            skipsReview(author.permissions, { communityId: post.communityId }),
            now,
          );
    const mentioned = await this.mentionedOpeners(orgId, post);
    const saved = await this.uow.run(async ({ discussion, outbox }) => {
      const next = await discussion.updatePostIf(
        orgId,
        postId,
        { status: 'scheduled', dueBy: now },
        patch,
      );
      if (!next) {
        return null;
      }
      await outbox.append([this.landed(orgId, next, this.meta(null, post.status), mentioned)]);
      return next;
    });
    if (!saved) {
      this.logger.debug('scheduled post already handled', { orgId, postId });
      return;
    }
    this.logger.info('scheduled post submitted', { orgId, postId, status: saved.status, refused });
    await this.syncCover(saved);
  }

  private async arm(
    orgId: string,
    actor: Actor,
    post: Post,
    previousScheduledAt: Date | null,
  ): Promise<void> {
    if (post.scheduledAt === null) {
      return;
    }
    try {
      await this.scheduler.at(POST_PUBLISH_JOB, post.scheduledAt, post.id, {
        orgId,
        postId: post.id,
      });
      return;
    } catch (err) {
      this.logger.error('post timer not set', { orgId, postId: post.id, err });
    }
    await this.uow.run(async ({ discussion, outbox }) => {
      const reverted = await discussion.updatePostIf(
        orgId,
        post.id,
        { status: 'scheduled', scheduledAt: post.scheduledAt! },
        previousScheduledAt ? { scheduledAt: previousScheduledAt } : DRAFT,
      );
      if (!reverted) {
        return;
      }
      await outbox.append([
        this.updated(
          orgId,
          reverted,
          this.meta(actor, reverted.status === 'draft' ? post.status : undefined),
        ),
      ]);
    });
    throw new UnavailableError('The post could not be scheduled; try again', { postId: post.id });
  }

  private syncCover(post: Post): Promise<void> {
    return this.images.syncPublicImages(
      post.orgId,
      post.id,
      post.status === 'published' && post.coverAssetId ? [post.coverAssetId] : [],
    );
  }

  private async disarm(orgId: string, postId: string): Promise<void> {
    try {
      await this.scheduler.cancel(POST_PUBLISH_JOB, postId);
    } catch (err) {
      this.logger.warn('post timer not cancelled', { orgId, postId, err });
    }
  }

  async approve(postId: string, actor: Actor): Promise<Post> {
    const orgId = actor.orgId;
    const { post } = await this.loadVisible(actor, postId);
    this.requireModerator(actor, post, 'approve');
    if (post.status !== 'pending') {
      throw new ConflictError('This post is not awaiting review');
    }
    const now = new Date();
    const mentioned = await this.mentionedOpeners(orgId, post);
    const updated = await this.uow.run(async ({ discussion, outbox }) => {
      const next = await this.updateFrom(discussion, post, 'This post is not awaiting review', {
        status: 'published',
        publishedAt: now,
        scheduledAt: null,
        removedBy: null,
      });
      await outbox.append([this.landed(orgId, next, this.meta(actor, post.status), mentioned)]);
      return next;
    });
    this.logger.info('post approved', { orgId, postId, actorId: actor.id });
    await this.syncCover(updated);
    return updated;
  }

  async remove(postId: string, actor: Actor): Promise<Post | null> {
    const orgId = actor.orgId;
    const { post } = await this.loadVisible(actor, postId);
    if (post.orgUserId !== actor.id) {
      this.requireModerator(actor, post, 'remove');
    }
    if (post.status === 'removed') {
      throw new ConflictError('This post was removed');
    }
    if (post.status === 'draft' || post.status === 'scheduled') {
      await this.deleteUnpublished(actor, post);
      return null;
    }
    const updated = await this.uow.run(async ({ discussion, outbox }) => {
      const next = await this.updateFrom(discussion, post, 'This post was removed', {
        status: 'removed',
        removedBy: actor.id,
      });
      const resolvedAt = new Date();
      const resolved =
        post.orgUserId === actor.id
          ? 0
          : await discussion.resolvePostFlags(orgId, postId, {
              resolvedAt,
              resolvedBy: actor.id,
              resolution: 'removed',
            });
      await outbox.append([
        ...(resolved > 0
          ? [
              discussionEvents.postFlagsResolved.make({
                orgId,
                data: {
                  postId,
                  spaceId: post.spaceId,
                  communityId: post.communityId,
                  resolution: 'removed',
                  resolvedBy: actor.id,
                  resolvedAt,
                },
                metadata: this.meta(actor),
              }),
            ]
          : []),
        discussionEvents.postRemoved.make({
          orgId,
          data: next,
          metadata: this.meta(actor, post.status),
        }),
      ]);
      return next;
    });
    this.logger.info('post removed', { orgId, postId, actorId: actor.id });
    await this.syncCover(updated);
    return updated;
  }

  private async deleteUnpublished(actor: Actor, post: Post): Promise<void> {
    this.assertAuthor(actor, post);
    const deleted = await this.uow.run(({ discussion }) =>
      discussion.deletePost(actor.orgId, post.id, UNPUBLISHED),
    );
    if (!deleted) {
      throw new ConflictError('This post cannot be deleted');
    }
    this.logger.info('post deleted', {
      orgId: actor.orgId,
      postId: post.id,
      status: post.status,
      actorId: actor.id,
    });
    if (post.status === 'scheduled') {
      await this.disarm(actor.orgId, post.id);
    }
  }

  async restore(postId: string, actor: Actor): Promise<Post> {
    const orgId = actor.orgId;
    const { post, space } = await this.loadVisible(actor, postId);
    this.requireModerator(actor, post, 'restore');
    if (post.status !== 'removed') {
      throw new ConflictError('This post was not removed');
    }
    const now = new Date();
    const author = post.orgUserId
      ? (await this.authors.permissionsOfMany(orgId, [post.orgUserId])).get(post.orgUserId)
      : undefined;
    const skips = author !== undefined && skipsReview(author, { communityId: post.communityId });
    const updated = await this.uow.run(async ({ discussion, outbox }) => {
      const next = await this.updateFrom(
        discussion,
        post,
        'This post was not removed',
        this.submissionOf(space.settings.requireReview, skips, post.publishedAt ?? now),
      );
      const metadata = this.meta(actor, post.status);
      await outbox.append([
        next.status === 'published'
          ? this.published(orgId, next, metadata, [])
          : this.updated(orgId, next, metadata),
      ]);
      return next;
    });
    this.logger.info('post restored', {
      orgId,
      postId,
      status: updated.status,
      actorId: actor.id,
    });
    await this.syncCover(updated);
    return updated;
  }

  pin(postId: string, actor: Actor): Promise<Post> {
    return this.moderate(postId, actor, { pinned: true }, (post) => post.pinned, 'post pinned');
  }

  unpin(postId: string, actor: Actor): Promise<Post> {
    return this.moderate(postId, actor, { pinned: false }, (post) => !post.pinned, 'post unpinned');
  }

  closeComments(postId: string, actor: Actor): Promise<Post> {
    return this.moderate(
      postId,
      actor,
      { commentsClosed: true },
      (post) => post.commentsClosed === true,
      'post comments closed',
    );
  }

  openComments(postId: string, actor: Actor): Promise<Post> {
    return this.moderate(
      postId,
      actor,
      { commentsClosed: false },
      (post) => post.commentsClosed === false,
      'post comments opened',
    );
  }

  setReactions(postId: string, enabled: boolean, actor: Actor): Promise<Post> {
    return this.moderate(
      postId,
      actor,
      { reactionsEnabled: enabled },
      (post) => post.reactionsEnabled === enabled,
      'post reactions changed',
    );
  }

  async setReaction(postId: string, emoji: ReactionEmoji | null, actor: Actor): Promise<void> {
    const orgId = actor.orgId;
    const { post, space } = await this.loadVisible(actor, postId);
    if (!(post.reactionsEnabled ?? space.settings.reactions)) {
      throw new ForbiddenError('Reactions are off on this post');
    }
    await this.uow.run(async ({ discussion, outbox }) => {
      const first = await discussion.setPostReaction(orgId, postId, actor.id, emoji);
      if (!first || emoji === null) {
        return;
      }
      await outbox.append([
        discussionEvents.postReactionAdded.make({
          orgId,
          data: {
            postId,
            spaceId: post.spaceId,
            communityId: post.communityId,
            orgUserId: actor.id,
            reaction: emoji,
          },
          metadata: this.meta(actor),
        }),
      ]);
    });
    this.logger.debug('post reaction set', { orgId, postId, orgUserId: actor.id });
  }

  async bookmark(postId: string, actor: Actor): Promise<void> {
    const orgId = actor.orgId;
    await this.loadVisible(actor, postId);
    await this.repo.bookmarkPost(orgId, postId, actor.id);
    this.logger.debug('post bookmarked', { orgId, postId, orgUserId: actor.id });
  }

  async unbookmark(postId: string, actor: Actor): Promise<void> {
    const orgId = actor.orgId;
    await this.loadVisible(actor, postId);
    await this.repo.unbookmarkPost(orgId, postId, actor.id);
    this.logger.debug('post unbookmarked', { orgId, postId, orgUserId: actor.id });
  }

  async flag(postId: string, reason: string, actor: Actor): Promise<PostFlag> {
    const orgId = actor.orgId;
    const { post } = await this.loadVisible(actor, postId);
    const now = new Date();
    const flag: PostFlag = {
      orgId,
      id: genId('postFlag'),
      postId,
      orgUserId: actor.id,
      reason,
      resolvedAt: null,
      resolution: null,
      resolvedBy: null,
      createdAt: now,
      updatedAt: now,
    };
    const saved = await this.uow.run(async ({ discussion, outbox }) => {
      const created = await discussion.insertPostFlag(orgId, flag);
      if (!created) {
        const existing = await discussion.findOpenPostFlag(orgId, postId, actor.id);
        if (!existing) {
          throw new NotFoundError('Flag', postId);
        }
        return existing;
      }
      await outbox.append([
        discussionEvents.postReported.make({
          orgId,
          data: { ...created, communityId: post.communityId },
          metadata: this.meta(actor),
        }),
      ]);
      return created;
    });
    this.logger.info('post flagged', { orgId, postId, flagId: saved.id, actorId: actor.id });
    return saved;
  }

  async resolveFlags(
    postId: string,
    resolution: Extract<PostFlagResolution, 'dismissed'>,
    actor: Actor,
  ): Promise<void> {
    const orgId = actor.orgId;
    const { post } = await this.loadVisible(actor, postId);
    this.requireModerator(actor, post, 'resolve flags');
    const resolvedAt = new Date();
    await this.uow.run(async ({ discussion, outbox }) => {
      const resolved = await discussion.resolvePostFlags(orgId, postId, {
        resolvedAt,
        resolvedBy: actor.id,
        resolution,
      });
      if (resolved === 0) {
        return;
      }
      await outbox.append([
        discussionEvents.postFlagsResolved.make({
          orgId,
          data: {
            postId,
            spaceId: post.spaceId,
            communityId: post.communityId,
            resolution,
            resolvedBy: actor.id,
            resolvedAt,
          },
          metadata: this.meta(actor),
        }),
      ]);
    });
    this.logger.info('post flags resolved', { orgId, postId, resolution, actorId: actor.id });
  }

  visible(postId: string, actor: Actor): Promise<{ post: Post; space: SpaceAggregate }> {
    return this.loadVisible(actor, postId);
  }

  find(orgId: string, postId: string): Promise<Post | null> {
    return this.repo.findPost(orgId, postId);
  }

  private async submittable(post: Post, space: SpaceAggregate, author: Actor): Promise<boolean> {
    if (!this.topicFits(space, post.topicId)) {
      return false;
    }
    return this.access.canOpen(space, author);
  }

  private async commitSubmission(
    orgId: string,
    post: Post,
    space: SpaceAggregate,
    skips: boolean,
    actor: Actor,
    now: Date,
  ): Promise<Post> {
    const mentioned = await this.mentionedOpeners(orgId, post);
    return this.uow.run(async ({ discussion, outbox }) => {
      const next = await discussion.updatePostIf(
        orgId,
        post.id,
        { status: post.status },
        this.submissionOf(space.settings.requireReview, skips, now),
      );
      if (!next) {
        throw new ConflictError('This post cannot be submitted');
      }
      await outbox.append([this.landed(orgId, next, this.meta(actor, post.status), mentioned)]);
      return next;
    });
  }

  private async moderate(
    postId: string,
    actor: Actor,
    patch: PostPatch,
    unchanged: (post: Post) => boolean,
    log: string,
  ): Promise<Post> {
    const orgId = actor.orgId;
    const { post } = await this.loadVisible(actor, postId);
    this.requireModerator(actor, post, log);
    if (post.status === 'removed') {
      throw new ConflictError('This post was removed');
    }
    if (unchanged(post)) {
      return post;
    }
    const updated = await this.uow.run(async ({ discussion, outbox }) => {
      const next = await discussion.updatePostIf(
        orgId,
        postId,
        {
          status: post.status,
          pinned: post.pinned,
          commentsClosed: post.commentsClosed,
          reactionsEnabled: post.reactionsEnabled,
        },
        patch,
      );
      if (!next) {
        return null;
      }
      await outbox.append([
        this.updated(
          orgId,
          next,
          this.meta(actor, next.status === 'pending' ? post.status : undefined),
        ),
      ]);
      return next;
    });
    if (!updated) {
      const current = await this.repo.findPost(orgId, postId);
      if (!current) {
        throw new NotFoundError('Post', postId);
      }
      if (current.status === 'removed') {
        throw new ConflictError('This post was removed');
      }
      return current;
    }
    this.logger.info(log, { orgId, postId, actorId: actor.id });
    return updated;
  }

  private async updateFrom(
    discussion: DiscussionRepository,
    post: Post,
    conflict: string,
    patch: PostPatch,
  ): Promise<Post> {
    const next = await discussion.updatePostIf(post.orgId, post.id, { status: post.status }, patch);
    if (!next) {
      throw new ConflictError(conflict);
    }
    return next;
  }

  private async mustUpdate(
    discussion: DiscussionRepository,
    orgId: string,
    postId: string,
    patch: PostPatch,
  ): Promise<Post> {
    const next = await discussion.updatePost(orgId, postId, patch);
    if (!next) {
      throw new NotFoundError('Post', postId);
    }
    return next;
  }

  private initial(input: CreatePostInput, space: SpaceAggregate, actor: Actor, now: Date) {
    if (input.mode === 'draft') {
      return { status: 'draft' as const, scheduledAt: null, publishedAt: null, removedBy: null };
    }
    if (input.mode === 'schedule') {
      if (!input.scheduledAt) {
        throw new InvalidInputError('A scheduled post needs a time');
      }
      if (input.scheduledAt <= now) {
        throw new InvalidInputError('A scheduled time must be in the future');
      }
      return {
        status: 'scheduled' as const,
        scheduledAt: input.scheduledAt,
        publishedAt: null,
        removedBy: null,
      };
    }
    return this.submissionOf(
      space.settings.requireReview,
      skipsReview(actor.permissions, { communityId: space.communityId }),
      now,
    );
  }

  private submissionOf(requireReview: boolean, skips: boolean, now: Date) {
    if (requireReview && !skips) {
      return { status: 'pending' as const, scheduledAt: null, publishedAt: null, removedBy: null };
    }
    return { status: 'published' as const, scheduledAt: null, publishedAt: now, removedBy: null };
  }

  private async requireOwnedImage(
    orgId: string,
    orgUserId: string,
    assetId: string | null,
  ): Promise<void> {
    if (assetId === null) {
      return;
    }
    if (!(await this.images.ownsImage(orgId, assetId, orgUserId))) {
      this.logger.debug('cover refused', { orgId, orgUserId, assetId });
      throw new NotFoundError('Asset', assetId);
    }
  }

  private async requireBodyAssets(
    orgId: string,
    orgUserId: string,
    assetIds: string[],
  ): Promise<void> {
    if (assetIds.length > MAX_BODY_ASSETS) {
      throw new InvalidInputError(`A post shows at most ${MAX_BODY_ASSETS} files`);
    }
    for (const assetId of assetIds) {
      if (!(await this.images.ownsUpload(orgId, assetId, orgUserId))) {
        this.logger.debug('body file refused', { orgId, orgUserId, assetId });
        throw new NotFoundError('Asset', assetId);
      }
    }
  }

  private async openSpace(
    actor: Actor,
    spaceId: string,
    communityId?: string | null,
  ): Promise<SpaceAggregate | null> {
    const space = await this.content.lookupSpace(actor.orgId, spaceId);
    if (!space || (communityId != null && space.communityId !== communityId)) {
      return null;
    }
    return (await this.access.canOpen(space, actor)) ? space : null;
  }

  private async requireOpen(
    actor: Actor,
    spaceId: string,
    communityId?: string,
  ): Promise<SpaceAggregate> {
    const space = await this.openSpace(actor, spaceId, communityId);
    if (!space) {
      throw new NotFoundError('Space', spaceId);
    }
    return space;
  }

  private async loadVisible(actor: Actor, postId: string) {
    const post = await this.repo.findPost(actor.orgId, postId);
    if (!post) {
      throw new NotFoundError('Post', postId);
    }
    const space = await this.openSpace(actor, post.spaceId);
    if (!space || !this.canSee(actor, post)) {
      throw new NotFoundError('Post', postId);
    }
    return { post, space };
  }

  private canSee(actor: Actor, post: Post): boolean {
    return (
      post.orgUserId === actor.id ||
      this.visibleStatuses(actor, post.communityId).includes(post.status)
    );
  }

  private visibleStatuses(actor: Actor, communityId: string): readonly PostStatus[] {
    return this.moderates(actor.permissions, communityId) ? MODERATOR_STATUSES : READER_STATUSES;
  }

  private moderates(permissions: EffectivePermissions, communityId: string): boolean {
    return permissions.has('communities:moderate', communityId);
  }

  private requireModerator(actor: Actor, post: Post, action: string): void {
    if (!this.moderates(actor.permissions, post.communityId)) {
      this.logger.warn('post moderation refused — not a moderator', {
        orgId: actor.orgId,
        postId: post.id,
        communityId: post.communityId,
        action,
        actorId: actor.id,
      });
      throw new ForbiddenError('You need communities:moderate');
    }
  }

  private assertAuthor(actor: Actor, post: Post): void {
    if (post.orgUserId !== actor.id) {
      throw new ForbiddenError('You can change only your own post');
    }
  }

  private topicFits(space: SpaceAggregate, topicId: string | null): boolean {
    return topicId === null || space.topics.some((topic) => topic.id === topicId);
  }

  private assertTopic(space: SpaceAggregate, topicId: string | null): void {
    if (topicId !== null && !this.topicFits(space, topicId)) {
      throw new NotFoundError('Topic', topicId);
    }
  }

  private patchChanges(post: Post, patch: UpdatePostInput): boolean {
    return (Object.keys(patch) as (keyof UpdatePostInput)[]).some((key) => {
      const value = patch[key];
      if (value === undefined) {
        return false;
      }
      if (key === 'extra') {
        return JSON.stringify(post.extra) !== JSON.stringify(value);
      }
      return post[key] !== value;
    });
  }

  private async mentionable(
    orgId: string,
    spaceId: string,
    title: string,
    body: string[],
  ): Promise<string[]> {
    return this.openersOf(orgId, spaceId, [...new Set([...mentionTokens(title), ...body])]);
  }

  private async openersOf(orgId: string, spaceId: string, orgUserIds: string[]): Promise<string[]> {
    if (orgUserIds.length === 0) {
      return [];
    }
    return keepAllowed(orgUserIds, await this.access.spaceOpenersAmong(orgId, spaceId, orgUserIds));
  }

  private async mentionedOpeners(orgId: string, post: Post): Promise<string[]> {
    return this.openersOf(
      orgId,
      post.spaceId,
      await this.repo.mentionsOfItem(orgId, 'post', post.id),
    );
  }

  private landed(
    orgId: string,
    post: Post,
    metadata: EventMeta,
    mentioned: string[],
  ): NewDiscussionEvent {
    if (post.status !== 'published') {
      return this.updated(orgId, post, metadata);
    }
    return this.published(orgId, post, metadata, mentioned);
  }

  private published(
    orgId: string,
    post: Post,
    metadata: EventMeta,
    mentionedOrgUserIds: string[],
  ): NewDiscussionEvent {
    return discussionEvents.postPublished.make({
      orgId,
      data: { ...post, mentionedOrgUserIds },
      metadata,
    });
  }

  private updated(
    orgId: string,
    post: Post,
    metadata: EventMeta,
    mentionedOrgUserIds: string[] = [],
  ): NewDiscussionEvent {
    return discussionEvents.postUpdated.make({
      orgId,
      data: { ...post, mentionedOrgUserIds },
      metadata,
    });
  }

  private meta(actor: Actor | null, previousStatus?: PostStatus | null): EventMeta {
    return {
      ...(actor ? { actorId: actor.id } : {}),
      ...(previousStatus !== undefined ? { previousStatus } : {}),
    };
  }
}
