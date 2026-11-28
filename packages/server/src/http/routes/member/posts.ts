import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../../app/container.js';
import { resolveActor } from '../../scope.js';
import {
  CommentView,
  CommunityParam,
  CommunitySpaceParam,
  CreatePost,
  BookmarksQuery,
  FeedQuery,
  MemberFeedQuery,
  OwnPostsQuery,
  FlagReason,
  CommentThreadsQuery,
  PostCommentsPage,
  PostComment,
  PostFeedPage,
  PostFlag,
  PostIdParam,
  PostView,
  Reactions,
  ResolvePostFlags,
  SchedulePost,
  SetPostReactions,
  SetPostSubscription,
  SetReaction,
  MemberModerationItemsPage,
  ModerationItemsQuery,
  UpdatePost,
  refusals,
} from '../../schemas/index.js';

export async function memberPostRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const posts = container.posts;
  const tags = ['Posts'];

  r.route({
    method: 'GET',
    url: '/api/member/communities/:communityId/feed',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberFeed',
      tags,
      summary: 'Published posts across the spaces you can open',
      description:
        'For a member of the community. Pinned posts first, then newest first; search their titles and text. 400 for an unknown sort; 404 when you are not a member.',
      params: CommunityParam,
      querystring: MemberFeedQuery,
      response: { 200: PostFeedPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.memberFeed(req.params.communityId, req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/communities/:communityId/own-posts',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listOwnPosts',
      tags,
      summary: 'Your own posts in a community, newest first',
      description:
        'For a member of the community. Your posts in any status, drafts included, in the spaces you can open; search their titles and text. 400 for an unknown sort; 404 when you are not a member.',
      params: CommunityParam,
      querystring: OwnPostsQuery,
      response: { 200: PostFeedPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.listOwn(req.params.communityId, req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/communities/:communityId/bookmarks',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listBookmarkedPosts',
      tags,
      summary: 'The posts you bookmarked in a community, newest bookmark first',
      description:
        'For a member of the community. Only posts you can still read; search their titles and text. 400 for an unknown sort; 404 when you are not a member.',
      params: CommunityParam,
      querystring: BookmarksQuery,
      response: { 200: PostFeedPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.listBookmarked(req.params.communityId, req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/communities/:communityId/spaces/:spaceId/feed',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getSpaceFeed',
      tags,
      summary: 'Published posts in a space',
      description:
        'For anyone who can open the space (403 otherwise). Filter by `topicId`; an unknown topic is a 404. 400 for an unknown sort.',
      params: CommunitySpaceParam,
      querystring: FeedQuery,
      response: { 200: PostFeedPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.spaceFeed(req.params.communityId, req.params.spaceId, req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/communities/:communityId/moderation-items',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listMemberModerationItems',
      tags,
      summary: 'List what awaits moderation in a community you moderate',
      description:
        'For a moderator who is a member of the community. One paged list of posts awaiting review and of posts, comments and messages with open flags, each with its author and its flags, oldest first. Filter by space and kind; search their text. People carry no email. 400 for an unknown sort.',
      params: CommunityParam,
      querystring: ModerationItemsQuery,
      response: { 200: MemberModerationItemsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.moderation.listMemberItems(req.params.communityId, req.query, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/communities/:communityId/spaces/:spaceId/posts',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createPost',
      tags,
      summary: 'Create a post',
      description:
        'For anyone who can open the space. `mode` decides the status: `draft`, `scheduled`, or on `submit` `published`, or `pending` when the space requires review and you do not hold `communities:moderate` on the community. 409 when the space has topics and none is given. 400 when a schedule is missing or in the past. 503 when a scheduled post could not be timed; the post is then kept as a draft, and `details.postId` names it, so open that draft instead of creating the post again.',
      params: CommunitySpaceParam,
      body: CreatePost,
      response: { 201: PostView, ...refusals(400, 403, 404, 409, 503) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const post = await posts.create(
        { ...req.body, communityId: req.params.communityId, spaceId: req.params.spaceId },
        actor,
      );
      req.log.info({ postId: post.id, status: post.status }, 'post created');
      return reply.code(201).send(post);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/posts/:postId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getPost',
      tags,
      summary: 'Read a post',
      description:
        'For anyone who can open the space while the post is published; for its author in any status; for moderators also while it is pending or removed. Any other post is a 404.',
      params: PostIdParam,
      response: { 200: PostView, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/member/posts/:postId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updatePost',
      tags,
      summary: 'Edit your own post',
      description:
        'Author only. Changes only the fields sent. 409 when the post is removed, or the topic rules of the space are not met.',
      params: PostIdParam,
      body: UpdatePost,
      response: { 200: PostView, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.update(req.params.postId, req.body, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/submit',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'submitPost',
      tags,
      summary: 'Submit your draft or scheduled post',
      description:
        'Author only. Publishes it now, or holds it for review when the space requires review and you do not hold `communities:moderate` on the community. A scheduled post is no longer published at its time. 409 when the post is not a draft or scheduled.',
      params: PostIdParam,
      response: { 200: PostView, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.submit(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/schedule',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'schedulePost',
      tags,
      summary: 'Schedule your post',
      description:
        'Author only. Schedules a draft, or moves a scheduled post to a new time; the post is submitted at `scheduledAt`. 409 when it is already submitted or removed, or the time is not in the future. 503 when the time could not be set; a draft stays a draft and a moved post keeps its previous time, and `details.postId` names the post.',
      params: PostIdParam,
      body: SchedulePost,
      response: { 200: PostView, ...refusals(403, 404, 409, 503) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.schedule(req.params.postId, req.body.scheduledAt, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/unschedule',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'unschedulePost',
      tags,
      summary: 'Unschedule your post',
      description:
        'Author only. The scheduled post becomes a draft and is not submitted at its time. 409 when the post is not scheduled.',
      params: PostIdParam,
      response: { 200: PostView, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.unschedule(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/approve',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'approvePost',
      tags,
      summary: 'Publish a post that awaits review in a space you moderate',
      description:
        'For a moderator who can open the space. 409 when the post is not awaiting review.',
      params: PostIdParam,
      response: { 200: PostView, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.approve(req.params.postId, null, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/remove',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'removePost',
      tags,
      summary: 'Remove your post, or one in a space you moderate',
      description:
        "The author can remove their own post; anyone else needs `communities:moderate` on the community. Takes a published or pending post down; removing someone else's post resolves its open flags as `removed`. 409 when it is already removed or was never submitted.",
      params: PostIdParam,
      response: { 200: PostView, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.remove(req.params.postId, null, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/restore',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'restorePost',
      tags,
      summary: 'Restore a removed post in a space you moderate',
      description: 'For a moderator who can open the space. 409 when the post is not removed.',
      params: PostIdParam,
      response: { 200: PostView, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.restore(req.params.postId, null, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/pin',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'pinPost',
      tags,
      summary: 'Pin a post in a space you moderate',
      description: 'For a moderator. Pinned posts lead the feeds. 409 when the post is removed.',
      params: PostIdParam,
      response: { 200: PostView, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.pin(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/unpin',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'unpinPost',
      tags,
      summary: 'Unpin a post in a space you moderate',
      description: 'For a moderator. 409 when the post is removed.',
      params: PostIdParam,
      response: { 200: PostView, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.unpin(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/comments/close',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'closePostComments',
      tags,
      summary: 'Close comments on a post in a space you moderate',
      description:
        'For a moderator. Nobody can comment until they are opened again. 409 when the post is removed.',
      params: PostIdParam,
      response: { 200: PostView, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.closeComments(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/comments/open',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'openPostComments',
      tags,
      summary: 'Open comments on a post in a space you moderate',
      description: 'For a moderator. 409 when the post is removed.',
      params: PostIdParam,
      response: { 200: PostView, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.openComments(req.params.postId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/member/posts/:postId/reactions',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'setPostReactionPolicy',
      tags,
      summary: 'Turn reactions on or off for a post in a space you moderate',
      description:
        "For a moderator. Overrides the space's reactions setting for this post. 409 when the post is removed.",
      params: PostIdParam,
      body: SetPostReactions,
      response: { 200: PostView, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.setReactions(req.params.postId, req.body.enabled, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/member/posts/:postId/reaction',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'setPostReaction',
      tags,
      summary: 'Set your reaction on a post',
      description:
        'For anyone who can read the post, while reactions are on for it (403 otherwise). Replaces any reaction you already had and returns the new counts.',
      params: PostIdParam,
      body: SetReaction,
      response: { 200: Reactions, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.setReaction(req.params.postId, req.body.emoji, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/member/posts/:postId/reaction',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'clearPostReaction',
      tags,
      summary: 'Withdraw your reaction from a post',
      description:
        'For anyone who can read the post, while reactions are on for it (403 otherwise). Returns the new counts.',
      params: PostIdParam,
      response: { 200: Reactions, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return posts.setReaction(req.params.postId, null, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/member/posts/:postId/subscription',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'setPostSubscription',
      tags,
      summary: 'Follow or mute a post, or clear either',
      description:
        'For anyone who can read the post. `following` notifies you of its new comments. `muted` stops its activity notifying you, until `mutedUntil` when given; mentions and actions on you still notify. `none` clears both.',
      params: PostIdParam,
      body: SetPostSubscription,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.subscriptions.setPost(req.params.postId, req.body, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/bookmark',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'bookmarkPost',
      tags,
      summary: 'Bookmark a post',
      description: 'For anyone who can read the post. Bookmarking twice is harmless.',
      params: PostIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await posts.bookmark(req.params.postId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/member/posts/:postId/bookmark',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'unbookmarkPost',
      tags,
      summary: 'Remove a bookmark',
      description: 'For anyone who can read the post. Harmless when you have not bookmarked it.',
      params: PostIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await posts.unbookmark(req.params.postId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/flags',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'flagPost',
      tags,
      summary: 'Flag a post for the moderators',
      description:
        'For anyone who can read the post. Flagging it again while your flag is open returns that flag.',
      params: PostIdParam,
      body: FlagReason,
      response: { 201: PostFlag, ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const flag = await posts.flag(req.params.postId, req.body.reason, actor);
      return reply.code(201).send(flag);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/flags/resolve',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'resolvePostFlags',
      tags,
      summary: 'Dismiss the open flags on a post in a space you moderate',
      description:
        'For a moderator who can open the space. Closes every open flag and leaves the post up.',
      params: PostIdParam,
      body: ResolvePostFlags,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await posts.resolveFlags(req.params.postId, req.body.resolution, null, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/posts/:postId/comments',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listPostComments',
      tags,
      summary: "Read a post's comments",
      description:
        'For anyone who can read the post. Pages by top-level comment, oldest first unless `sort=-createdAt`. Each page carries its top-level comments and all of their replies; `total` counts top-level comments. `search` keeps the top-level comments whose text, or the text of a reply you can read, matches; a removed comment never matches.',
      params: PostIdParam,
      querystring: CommentThreadsQuery,
      response: { 200: PostCommentsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.discussion.postComments(req.params.postId, req.query, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/posts/:postId/comments',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createPostComment',
      tags,
      summary: 'Comment on a post',
      description:
        'For anyone who can read the post, while its comments are open (403 otherwise). Replies nest one level. 409 when the post is not published.',
      params: PostIdParam,
      body: PostComment,
      response: { 201: CommentView, ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const comment = await container.discussion.postComment(
        { postId: req.params.postId, parentId: req.body.parentId, body: req.body.body },
        actor,
      );
      return reply.code(201).send(comment);
    },
  });
}
