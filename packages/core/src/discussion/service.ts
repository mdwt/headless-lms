import { genId } from '../shared/id.js';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
} from '../shared/errors.js';
import type { Logger } from '../shared/ports.js';
import { noopLogger } from '../shared/logger.js';
import type { EffectivePermissions } from '../shared/actor.js';
import type { Comment, CommentFlag, CommentSettings } from './model.js';
import type {
  Activity,
  ActivitySettings,
  CommentFlagResolution,
  Post,
  SpaceAggregate,
} from '../types/index.js';
import type { CommentsConfig, ReactionEmoji } from './types.js';
import type {
  ActivityGetter,
  Actor,
  AuthorPermissionReader,
  OrgUserReader,
  CommunityAccess,
  ContentAccessReader,
  DiscussionRepository,
  DiscussionService,
  DiscussionUnitOfWork,
  PostCommentInput,
  PostService,
} from './ports.js';
import { discussionEvents } from './events.js';
import { keepAllowed, mentionTokens } from './mentions.js';
import { skipsReview } from './rules.js';

/** A course with no stored settings. Discussion is opt-in, so the common case
 *  persists no row at all and every existing course stays silent. */
export const DEFAULT_SETTINGS = {
  enabled: false,
  threaded: true,
  requireReview: false,
  reactions: true,
} as const satisfies CommentSettings;

type Where =
  | { kind: 'course'; courseId: string; activity: Activity }
  | { kind: 'post'; communityId: string; post: Post; space: SpaceAggregate };

export type DiscussionServiceParams = {
  repo: DiscussionRepository;
  access: ContentAccessReader;
  content: ActivityGetter;
  posts: Pick<PostService, 'visible' | 'find'>;
  spaces: Pick<CommunityAccess, 'spaceOpenersAmong'>;
  authors: AuthorPermissionReader;
  orgUsers: OrgUserReader;
  uow: DiscussionUnitOfWork;
  logger?: Logger;
};

export class DiscussionServiceImpl implements DiscussionService {
  private readonly repo: DiscussionRepository;
  private readonly access: ContentAccessReader;
  private readonly content: ActivityGetter;
  private readonly posts: Pick<PostService, 'visible' | 'find'>;
  private readonly spaces: Pick<CommunityAccess, 'spaceOpenersAmong'>;
  private readonly authors: AuthorPermissionReader;
  private readonly orgUsers: OrgUserReader;
  private readonly uow: DiscussionUnitOfWork;
  private readonly logger: Logger;

  constructor(params: DiscussionServiceParams) {
    this.repo = params.repo;
    this.access = params.access;
    this.content = params.content;
    this.posts = params.posts;
    this.spaces = params.spaces;
    this.authors = params.authors;
    this.orgUsers = params.orgUsers;
    this.uow = params.uow;
    this.logger = params.logger ?? noopLogger;
  }

  private async configOf(orgId: string, activity: Activity): Promise<CommentsConfig> {
    const stored = await this.content.getCourseSettings(orgId, activity.courseId);
    const settings = { ...DEFAULT_SETTINGS, ...stored?.comments };
    // Comments off for the course cannot be overridden back on by an activity:
    // the course switch is the master.
    const rule = ((activity.settings ?? {}) as ActivitySettings).comments ?? 'inherit';
    return {
      enabled: settings.enabled && rule !== 'never',
      threaded: settings.threaded,
      requireReview: settings.requireReview,
      reactions: settings.reactions,
    };
  }

  private async badgesOf(
    orgId: string,
    orgUserIds: string[],
  ): Promise<Map<string, EffectivePermissions>> {
    return this.authors.permissionsOfMany(orgId, [...new Set(orgUserIds)]);
  }

  private activityIdOf(comment: Comment): string {
    if (comment.activityId === null) {
      throw new NotFoundError('Activity', comment.id);
    }
    return comment.activityId;
  }

  private system(orgId: string): Actor {
    return this.authors.systemActor(orgId);
  }

  private async activityOf(orgId: string, activityId: string): Promise<Activity | null> {
    return this.content.lookupActivity(orgId, activityId);
  }

  private async opensLesson(actor: Actor, activity: Activity): Promise<boolean> {
    if (actor.permissions.has('courses:read', activity.courseId)) {
      return true;
    }
    return (
      (await this.content.lessonPublished(actor.orgId, activity.id)) &&
      (await this.access.hasAccess(actor.orgId, actor.id, activity.courseId))
    );
  }

  private async requireActivityOpen(activityId: string, actor: Actor): Promise<Activity> {
    const activity = await this.activityOf(actor.orgId, activityId);
    if (!activity) {
      throw new NotFoundError('Activity', activityId);
    }
    if (!(await this.opensLesson(actor, activity))) {
      this.logger.warn('activity refused — no access', {
        orgId: actor.orgId,
        activityId,
        actorId: actor.id,
      });
      throw new NotFoundError('Activity', activityId);
    }
    return activity;
  }

  private async courseOpeners(
    orgId: string,
    activity: Activity,
    orgUserIds: string[],
  ): Promise<string[]> {
    if (orgUserIds.length === 0) {
      return [];
    }
    const courseId = activity.courseId;
    const [people, permissions, published] = await Promise.all([
      this.orgUsers.getOrgUsersByIds(orgId, orgUserIds),
      this.badgesOf(orgId, orgUserIds),
      this.content.lessonPublished(orgId, activity.id),
    ]);
    const existing = new Set(people.map((person) => person.id));
    const opens = await Promise.all(
      orgUserIds.map(async (orgUserId) => {
        if (!existing.has(orgUserId)) {
          return false;
        }
        return (
          (permissions.get(orgUserId)?.has('courses:read', courseId) ?? false) ||
          (published && this.access.hasAccess(orgId, orgUserId, courseId))
        );
      }),
    );
    return orgUserIds.filter((_, index) => opens[index]);
  }

  private async spaceOpeners(orgId: string, spaceId: string, orgUserIds: string[]) {
    if (orgUserIds.length === 0) {
      return [];
    }
    return keepAllowed(orgUserIds, await this.spaces.spaceOpenersAmong(orgId, spaceId, orgUserIds));
  }

  private async openersOf(orgId: string, comment: Comment, orgUserIds: string[]) {
    if (orgUserIds.length === 0) {
      return [];
    }
    if (comment.postId) {
      const post = await this.posts.find(orgId, comment.postId);
      return post ? this.spaceOpeners(orgId, post.spaceId, orgUserIds) : [];
    }
    const activity = await this.activityOf(orgId, this.activityIdOf(comment));
    return activity ? this.courseOpeners(orgId, activity, orgUserIds) : [];
  }

  commenterIds(
    orgId: string,
    target: { postId: string } | { activityId: string },
  ): Promise<string[]> {
    return this.repo.commenterIds(orgId, target);
  }

  async postComment(input: PostCommentInput, actor: Actor): Promise<string> {
    this.assertContent(input.body);
    if (input.postId) {
      return this.postOnPost(input.postId, input, actor);
    }
    const activityId = input.activityId;
    if (!activityId) {
      throw new NotFoundError('Activity', activityId ?? '');
    }
    return this.postOnActivity(activityId, input, actor);
  }

  private assertContent(body: string): void {
    if (body.trim() === '') {
      throw new InvalidInputError('A comment needs text');
    }
  }

  private async postOnActivity(
    activityId: string,
    { parentId, body }: PostCommentInput,
    actor: Actor,
  ): Promise<string> {
    const orgId = actor.orgId;
    const activity = await this.requireActivityOpen(activityId, actor);
    const config = await this.configOf(orgId, activity);

    if (!config.enabled) {
      throw new ForbiddenError('Discussion is not open on this activity');
    }

    if (parentId !== null) {
      if (!config.threaded) {
        throw new ForbiddenError('Replies are off on this course');
      }
      const parent = await this.repo.findComment(orgId, parentId);
      if (!parent || parent.activityId !== activityId) {
        throw new NotFoundError('Comment', parentId);
      }

      if (parent.parentId !== null) {
        throw new ForbiddenError('A reply cannot have replies of its own');
      }

      if (parent.status !== 'published') {
        throw new ForbiddenError('You can reply only to a published comment');
      }
    }

    const status: Comment['status'] =
      config.requireReview && !skipsReview(actor.permissions, { courseId: activity.courseId })
        ? 'pending'
        : 'published';

    const comment: Comment = {
      id: genId('comment'),
      orgId,
      activityId,
      postId: null,
      communityId: null,
      parentId,
      orgUserId: actor.id,
      body,
      status,
      removedBy: null,
      editedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const mentioned = await this.courseOpeners(orgId, activity, mentionTokens(body));
    const saved = await this.uow.run(async (scope) => {
      const row = await scope.discussion.insertComment(orgId, comment);
      await scope.discussion.syncMentions(orgId, 'comment', row.id, mentioned, comment.createdAt);
      await scope.outbox.append([
        discussionEvents.commentCreated.make({
          orgId,
          data: { ...row, mentionedOrgUserIds: status === 'published' ? mentioned : [] },
          metadata: { actorId: actor.id },
        }),
      ]);
      this.logger.info('comment created', { orgId, commentId: row.id, status, actorId: actor.id });
      return row;
    });
    return saved.id;
  }

  private async postOnPost(
    postId: string,
    { parentId, body }: PostCommentInput,
    actor: Actor,
  ): Promise<string> {
    const orgId = actor.orgId;
    const { post, space } = await this.posts.visible(postId, actor);
    if (post.status !== 'published') {
      throw new ConflictError('This post is not published');
    }
    if (!this.commentsOpen(post, space)) {
      throw new ForbiddenError('Comments are closed on this post');
    }
    if (parentId !== null) {
      const parent = await this.repo.findComment(orgId, parentId);
      if (!parent || parent.postId !== postId) {
        throw new NotFoundError('Comment', parentId);
      }
      if (parent.parentId !== null) {
        throw new ForbiddenError('A reply cannot have replies of its own');
      }
      if (parent.status !== 'published') {
        throw new ForbiddenError('You can reply only to a published comment');
      }
    }
    const now = new Date();
    const comment: Comment = {
      id: genId('comment'),
      orgId,
      activityId: null,
      postId,
      communityId: post.communityId,
      parentId,
      orgUserId: actor.id,
      body,
      status: 'published',
      removedBy: null,
      editedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const mentioned = await this.spaceOpeners(orgId, post.spaceId, mentionTokens(body));
    const saved = await this.uow.run(async (scope) => {
      const row = await scope.discussion.insertComment(orgId, comment);
      await scope.discussion.syncMentions(orgId, 'comment', row.id, mentioned, now);
      await scope.outbox.append([
        discussionEvents.commentCreated.make({
          orgId,
          data: { ...row, mentionedOrgUserIds: mentioned },
          metadata: { actorId: actor.id },
        }),
      ]);
      this.logger.info('comment created', {
        orgId,
        commentId: row.id,
        postId,
        status: 'published',
        actorId: actor.id,
      });
      return row;
    });
    return saved.id;
  }

  private async postOfComment(
    actor: Actor,
    commentId: string,
    postId: string,
  ): Promise<{ post: Post; space: SpaceAggregate }> {
    try {
      return await this.posts.visible(postId, actor);
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw new NotFoundError('Comment', commentId);
      }
      throw error;
    }
  }

  private commentsOpen(post: Post, space: SpaceAggregate): boolean {
    return post.commentsClosed === null ? space.settings.comments : !post.commentsClosed;
  }

  /** Where the comment sits, having proved the actor may reach it: the post
   *  is visible to them, or they open the course. */
  private async whereOf(comment: Comment, actor: Actor): Promise<Where> {
    if (comment.postId) {
      const { post, space } = await this.postOfComment(actor, comment.id, comment.postId);
      return this.readable(comment, actor, {
        kind: 'post',
        communityId: post.communityId,
        post,
        space,
      });
    }
    const activity = await this.activityOf(actor.orgId, this.activityIdOf(comment));
    if (!activity) {
      throw new NotFoundError('Comment', comment.id);
    }
    if (!(await this.opensLesson(actor, activity))) {
      this.logger.warn('comment refused — no access', {
        orgId: actor.orgId,
        commentId: comment.id,
        actorId: actor.id,
      });
      throw new NotFoundError('Comment', comment.id);
    }
    return this.readable(comment, actor, { kind: 'course', courseId: activity.courseId, activity });
  }

  private readable(comment: Comment, actor: Actor, where: Where): Where {
    if (
      comment.status === 'pending' &&
      comment.orgUserId !== actor.id &&
      !this.moderates(actor, where)
    ) {
      throw new NotFoundError('Comment', comment.id);
    }
    return where;
  }

  private moderates(actor: Actor, where: Where): boolean {
    return where.kind === 'course'
      ? actor.permissions.has('courses:moderate', where.courseId)
      : actor.permissions.has('communities:moderate', where.communityId);
  }

  private requireModerates(actor: Actor, where: Where): void {
    actor.permissions.require(
      where.kind === 'course' ? 'courses:moderate' : 'communities:moderate',
      where.kind === 'course' ? where.courseId : where.communityId,
    );
  }

  private async find(commentId: string, actor: Actor, action: string): Promise<Comment> {
    const comment = await this.getComment(actor.orgId, commentId);
    if (!comment) {
      this.logger.warn(`comment ${action} rejected — not found`, {
        orgId: actor.orgId,
        commentId,
        actorId: actor.id,
      });
      throw new NotFoundError('Comment', commentId);
    }
    return comment;
  }

  async edit(commentId: string, body: string, actor: Actor): Promise<void> {
    this.assertContent(body);
    const orgId = actor.orgId;
    const { comment, config } = await this.loadWithConfig(commentId, actor);
    if (!config.enabled) {
      throw new ForbiddenError(
        comment.postId
          ? 'Comments are closed on this post'
          : 'Discussion is not open on this activity',
      );
    }
    // Editing is the author's alone — moderators remove, they do not rewrite.
    if (comment.orgUserId !== actor.id) {
      throw new ForbiddenError('You can edit only your own comment');
    }
    if (comment.status === 'removed') {
      throw new ForbiddenError('A removed comment cannot be edited');
    }
    const candidates = await this.openersOf(orgId, comment, mentionTokens(body));
    await this.uow.run(async (scope) => {
      const next = await scope.discussion.updateComment(
        orgId,
        commentId,
        comment.body === body ? { body } : { body, editedAt: new Date() },
        comment.status,
      );
      if (!next) {
        throw new ConflictError('This comment was changed');
      }
      const added = await scope.discussion.syncMentions(
        orgId,
        'comment',
        commentId,
        candidates,
        new Date(),
      );
      await scope.outbox.append([
        discussionEvents.commentUpdated.make({
          orgId,
          data: {
            ...next,
            mentionedOrgUserIds: next.status === 'published' ? keepAllowed(candidates, added) : [],
          },
          metadata: { actorId: actor.id },
        }),
      ]);
    });
    this.logger.info('comment edited', { orgId, commentId, actorId: actor.id });
  }

  async remove(commentId: string, actor: Actor): Promise<void> {
    const orgId = actor.orgId;
    const comment = await this.find(commentId, actor, 'remove');
    const where = await this.whereOf(comment, actor);
    if (comment.orgUserId !== actor.id && !this.moderates(actor, where)) {
      this.logger.warn('comment remove refused — not the author or a moderator', {
        orgId,
        commentId,
        actorId: actor.id,
      });
      throw new ForbiddenError('You cannot remove this comment');
    }

    if (comment.status === 'removed') {
      return;
    }

    const done = await this.uow.run(async (scope) => {
      const updated = await scope.discussion.updateComment(
        orgId,
        commentId,
        { status: 'removed', removedBy: actor.id },
        comment.status,
      );
      if (!updated) {
        return false;
      }
      const resolvedAt = new Date();
      const resolved =
        comment.orgUserId === actor.id
          ? 0
          : await scope.discussion.resolveCommentFlags(orgId, commentId, {
              resolvedAt,
              resolvedBy: actor.id,
              resolution: 'removed',
            });
      await scope.outbox.append([
        ...(resolved > 0
          ? [
              discussionEvents.commentFlagsResolved.make({
                orgId,
                data: {
                  commentId,
                  activityId: comment.activityId,
                  postId: comment.postId,
                  communityId: comment.communityId,
                  resolution: 'removed',
                  resolvedBy: actor.id,
                  resolvedAt,
                },
                metadata: { actorId: actor.id },
              }),
            ]
          : []),
        discussionEvents.commentRemoved.make({
          orgId,
          data: updated,
          metadata: { actorId: actor.id },
        }),
      ]);
      this.logger.info('comment removed', { orgId, commentId, actorId: actor.id });
      return true;
    });
    if (!done) {
      await this.mustExist(orgId, commentId);
    }
  }

  async restore(commentId: string, actor: Actor): Promise<void> {
    const comment = await this.find(commentId, actor, 'restore');
    const where = await this.whereOf(comment, actor);
    this.requireModerates(actor, where);
    if (comment.status !== 'removed') {
      return;
    }
    const orgId = actor.orgId;
    const done = await this.uow.run(async (scope) => {
      const updated = await scope.discussion.updateComment(
        orgId,
        commentId,
        { status: 'published', removedBy: null },
        'removed',
      );
      if (!updated) {
        return false;
      }
      await scope.outbox.append([
        discussionEvents.commentRestored.make({
          orgId,
          data: updated,
          metadata: { actorId: actor.id },
        }),
      ]);
      this.logger.info('comment restored', { orgId, commentId, actorId: actor.id });
      return true;
    });
    if (!done) {
      await this.mustExist(orgId, commentId);
    }
  }

  private async mustExist(orgId: string, commentId: string): Promise<void> {
    if (!(await this.getComment(orgId, commentId))) {
      throw new NotFoundError('Comment', commentId);
    }
  }

  /** Load a comment together with where it sits and the comments config that
   *  applies there, having proved the actor may reach it at all. Every path
   *  that acts on one comment needs them, and none should read the row twice. */
  private async loadWithConfig(
    commentId: string,
    actor: Actor,
  ): Promise<{ comment: Comment; config: CommentsConfig; where: Where }> {
    const comment = await this.getComment(actor.orgId, commentId);
    if (!comment) {
      throw new NotFoundError('Comment', commentId);
    }
    const where = await this.whereOf(comment, actor);
    if (where.kind === 'post') {
      const config: CommentsConfig = {
        enabled: this.commentsOpen(where.post, where.space),
        threaded: true,
        requireReview: false,
        reactions: where.post.reactionsEnabled ?? where.space.settings.reactions,
      };
      return { comment, config, where };
    }
    return { comment, config: await this.configOf(actor.orgId, where.activity), where };
  }

  async setReaction(commentId: string, emoji: ReactionEmoji | null, actor: Actor): Promise<void> {
    const orgId = actor.orgId;
    const { comment, config, where } = await this.loadWithConfig(commentId, actor);
    if (!config.enabled && !comment.postId) {
      throw new ForbiddenError('Discussion is not open on this activity');
    }
    if (!config.reactions && emoji !== null) {
      throw new ForbiddenError(
        comment.postId ? 'Reactions are off on this post' : 'Reactions are off on this course',
      );
    }
    if (comment.status === 'removed') {
      throw new ForbiddenError('A removed comment cannot be reacted to');
    }
    await this.uow.run(async (scope) => {
      const first = await scope.discussion.setCommentReaction(orgId, commentId, actor.id, emoji);
      if (!first || emoji === null) {
        return;
      }
      await scope.outbox.append([
        discussionEvents.commentReactionAdded.make({
          orgId,
          data: {
            commentId,
            postId: comment.postId,
            activityId: comment.activityId,
            spaceId: where.kind === 'post' ? where.post.spaceId : null,
            communityId: comment.communityId,
            orgUserId: actor.id,
            reaction: emoji,
          },
          metadata: { actorId: actor.id },
        }),
      ]);
    });
  }

  async approve(commentId: string, actor: Actor): Promise<void> {
    const comment = await this.find(commentId, actor, 'approve');
    const where = await this.whereOf(comment, actor);
    this.requireModerates(actor, where);
    const orgId = actor.orgId;
    if (comment.status !== 'pending') {
      throw new ConflictError('Only a comment awaiting review can be approved');
    }
    const mentioned = await this.openersOf(
      orgId,
      comment,
      await this.repo.mentionsOfItem(orgId, 'comment', commentId),
    );
    const done = await this.uow.run(async (scope) => {
      const updated = await scope.discussion.updateComment(
        orgId,
        commentId,
        { status: 'published' },
        'pending',
      );
      if (!updated) {
        return false;
      }
      await scope.outbox.append([
        discussionEvents.commentPublished.make({
          orgId,
          data: { ...updated, mentionedOrgUserIds: mentioned },
          metadata: { actorId: actor.id },
        }),
      ]);
      this.logger.info('comment published', { orgId, commentId, actorId: actor.id });
      return true;
    });
    if (!done) {
      await this.mustExist(orgId, commentId);
      throw new ConflictError('Only a comment awaiting review can be approved');
    }
  }

  async resolveFlags(
    commentId: string,
    resolution: Extract<CommentFlagResolution, 'dismissed'>,
    actor: Actor,
  ): Promise<void> {
    const comment = await this.find(commentId, actor, 'flags resolve');
    const where = await this.whereOf(comment, actor);
    this.requireModerates(actor, where);
    const resolvedAt = new Date();
    await this.uow.run(async ({ discussion, outbox }) => {
      const resolved = await discussion.resolveCommentFlags(actor.orgId, commentId, {
        resolvedAt,
        resolvedBy: actor.id,
        resolution,
      });
      if (resolved === 0) {
        return;
      }
      await outbox.append([
        discussionEvents.commentFlagsResolved.make({
          orgId: actor.orgId,
          data: {
            commentId,
            activityId: comment.activityId,
            postId: comment.postId,
            communityId: comment.communityId,
            resolution,
            resolvedBy: actor.id,
            resolvedAt,
          },
          metadata: { actorId: actor.id },
        }),
      ]);
    });
    this.logger.info('comment flags resolved', {
      orgId: actor.orgId,
      commentId,
      resolution,
      actorId: actor.id,
    });
  }

  async flag(commentId: string, reason: string, actor: Actor): Promise<CommentFlag> {
    const orgId = actor.orgId;
    const { comment, config } = await this.loadWithConfig(commentId, actor);
    // Locked accepts flags — a locked activity can still hold something a
    // moderator needs to see. Hidden does not: nothing in it is being served,
    // so nobody is looking at a comment to flag.
    if (!config.enabled && !comment.postId) {
      throw new ForbiddenError('Discussion is not open on this activity');
    }
    const now = new Date();
    const flag: CommentFlag = {
      id: genId('commentReport'),
      orgId,
      commentId,
      orgUserId: actor.id,
      reason,
      resolvedAt: null,
      resolution: null,
      resolvedBy: null,
      createdAt: now,
      updatedAt: now,
    };
    return this.uow.run(async (scope) => {
      const saved = await scope.discussion.insertCommentFlag(orgId, flag);
      if (!saved) {
        const existing = await scope.discussion.findOpenCommentFlag(orgId, commentId, actor.id);
        if (!existing) {
          throw new NotFoundError('Flag', commentId);
        }
        return existing;
      }
      await scope.outbox.append([
        discussionEvents.commentReported.make({
          orgId,
          data: { ...saved, communityId: comment.communityId },
          metadata: { actorId: actor.id },
        }),
      ]);
      this.logger.info('comment flagged', { orgId, commentId, actorId: actor.id });
      return saved;
    });
  }

  getComment(orgId: string, commentId: string): Promise<Comment | null> {
    return this.repo.findComment(orgId, commentId);
  }

  assetsInUse(orgId: string, assetIds: string[]): Promise<string[]> {
    return this.repo.assetsInUse(orgId, assetIds);
  }
}
