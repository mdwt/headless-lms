import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';
import {
  CommunityIdParam,
  CreatePost,
  FlagReason,
  FlagsPage,
  FlagsQuery,
  PostDetail,
  PostIdParam,
  PostsPage,
  PostsQuery,
  ResolvePostFlags,
  SchedulePost,
  SetPostReactions,
  SetPostSubscription,
  SetReaction,
  UpdatePost,
  refusals,
} from '../schemas/index.js';

const READABLE =
  'A post is readable by its author in any status; by anyone who can open its space while it is `published`; and by a holder of `communities:moderate` on the community who can open the space while it is `pending` or `removed`. Any other post answers 404.';
const RETURNS = 'Returns the post as `getPost` reads it afterwards.';
const MODERATOR =
  'Requires `communities:moderate` on the community of the post (403 otherwise), on a post the caller can read (404 otherwise).';

export async function postsRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const posts = container.posts;
  const queries = container.queries;
  const tags = ['Posts'];

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/posts',
    schema: {
      operationId: 'listPosts',
      tags,
      summary: 'List the posts of a community',
      description:
        "For a member of the community: a person who holds `communities:read` on it, or an active grant to it while it is published. Returns the posts in the spaces the caller can open: published posts, the caller's own posts in every status and, for a holder of `communities:moderate` on the community, pending and removed posts. Each post comes with its space, its author and their badge, the reaction counts and the caller's own reaction, the number of published comments, the caller's follow or mute and bookmark, the people it mentions and links to its cover and the files its body shows. A moderator reads a post's flags through `listFlags`. Filter with `status`, `spaceId`, `topicId`, `author`, `bookmarked` and `flagged`; a filter never refuses, it keeps fewer rows, except `flagged`, which requires `communities:moderate` on the community. Sort with `sort`; `pinned` when absent; the `flaggedAt` sort requires `communities:moderate` on the community. 403 when `flagged` or the `flaggedAt` sort is sent without `communities:moderate`. 404 when the community does not exist or the caller is not a member of it.",
      params: CommunityIdParam,
      querystring: PostsQuery,
      response: { 200: PostsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return queries.posts.listPosts(req.params.communityId, req.query, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/posts',
    schema: {
      operationId: 'createPost',
      tags,
      summary: 'Create a post in a space of a community',
      description: `For anyone who can open the space named by \`spaceId\`. \`mode\` decides the status: \`draft\`; \`scheduled\`, with a timer that submits it at \`scheduledAt\`; or on \`submit\` \`published\`, or \`pending\` when the space requires review and the caller does not hold \`communities:moderate\` on the community. Emits \`discussion.post.created\`, and \`discussion.post.published\` with the people the post mentions when it is published at once. ${RETURNS} 400 when a schedule has no time or a time that is not in the future, or the body shows more than 20 files. 404 when the caller cannot open the space, the space is not in this community, the topic is not one of the space's topics, or the cover or a file the body shows is not a finalized upload of the caller. 503 when the timer of a scheduled post could not be set; the post is then kept as a draft and \`details.postId\` names it, so open that draft instead of creating the post again.`,
      params: CommunityIdParam,
      body: CreatePost,
      response: { 201: PostDetail, ...refusals(400, 403, 404, 503) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const post = await posts.create({ ...req.body, communityId: req.params.communityId }, actor);
      req.log.info({ postId: post.id, status: post.status }, 'post created');
      return reply.code(201).send(await queries.posts.getPost(post.id, actor));
    },
  });

  r.route({
    method: 'GET',
    url: '/api/posts/:postId',
    schema: {
      operationId: 'getPost',
      tags,
      summary: 'Read a post',
      description: `${READABLE} Returns the post with its space, its author and their badge, the reaction counts and the caller's own reaction, the number of published comments, the caller's follow or mute and bookmark, the people it mentions and links to its cover and the files its body shows. A moderator reads its flags through \`listFlags\` with \`itemId\`.`,
      params: PostIdParam,
      response: { 200: PostDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/posts/:postId',
    schema: {
      operationId: 'updatePost',
      tags,
      summary: 'Edit a post',
      description: `For the author of the post (403 for anyone else who can read it, 404 otherwise). Changes only the fields sent and keeps the status. Emits \`discussion.post.updated\`, naming the people a published post newly mentions; nothing is emitted when no field changes. ${RETURNS} 400 when the body shows more than 20 files. 404 when the topic is not one of the space's topics, or the cover or a file the body shows is not a finalized upload of the caller. 409 when the post is removed.`,
      params: PostIdParam,
      body: UpdatePost,
      response: { 200: PostDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.update(req.params.postId, req.body, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/submit',
    schema: {
      operationId: 'submitPost',
      tags,
      summary: 'Submit a draft or scheduled post',
      description: `For the author of the post (403 for anyone else who can read it, 404 otherwise). The post becomes \`published\`, or \`pending\` when the space requires review and the author does not hold \`communities:moderate\` on the community; the timer of a scheduled post is cancelled. Emits \`discussion.post.published\` with the people the post mentions, or \`discussion.post.updated\` when it is held for review. ${RETURNS} 404 when its topic is no longer one of the space's topics. 409 when the post is not a draft or scheduled.`,
      params: PostIdParam,
      response: { 200: PostDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.submit(req.params.postId, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/schedule',
    schema: {
      operationId: 'schedulePost',
      tags,
      summary: 'Schedule a post',
      description: `For the author of the post (403 for anyone else who can read it, 404 otherwise). Schedules a draft, or moves a scheduled post to a new time, and sets the timer that submits it at \`scheduledAt\`. Emits \`discussion.post.updated\`. ${RETURNS} 400 when the time is not in the future. 409 when the post is pending, published or removed. 503 when the timer could not be set; a draft stays a draft and a moved post keeps its previous time, and \`details.postId\` names the post.`,
      params: PostIdParam,
      body: SchedulePost,
      response: { 200: PostDetail, ...refusals(400, 403, 404, 409, 503) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.schedule(req.params.postId, req.body.scheduledAt, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/unschedule',
    schema: {
      operationId: 'unschedulePost',
      tags,
      summary: 'Unschedule a post',
      description: `For the author of the post (403 for anyone else who can read it, 404 otherwise). The scheduled post becomes a draft and its timer is cancelled. Emits \`discussion.post.updated\`. ${RETURNS} 409 when the post is not scheduled.`,
      params: PostIdParam,
      response: { 200: PostDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.unschedule(req.params.postId, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/approve',
    schema: {
      operationId: 'approvePost',
      tags,
      summary: 'Publish a post that is awaiting review',
      description: `${MODERATOR} The pending post becomes \`published\`. Emits \`discussion.post.published\` with the people the post mentions. ${RETURNS} 409 when the post is not pending.`,
      params: PostIdParam,
      response: { 200: PostDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.approve(req.params.postId, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/remove',
    schema: {
      operationId: 'removePost',
      tags,
      summary: 'Remove a post',
      description: `For the author of the post, or a holder of \`communities:moderate\` on its community (403 for anyone else who can read it, 404 otherwise). A published or pending post becomes \`removed\` and records who removed it; when someone other than the author removes it, its open flags are resolved as \`removed\` and \`discussion.post.flags.resolved\` is emitted. Emits \`discussion.post.removed\`. ${RETURNS} The author's draft or scheduled post is deleted for good instead, its scheduled publish is cancelled, no event is emitted and the response is 204. 409 when the post is already removed.`,
      params: PostIdParam,
      response: { 200: PostDetail, 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const removed = await posts.remove(req.params.postId, actor);
      if (!removed) {
        return reply.code(204).send();
      }
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/restore',
    schema: {
      operationId: 'restorePost',
      tags,
      summary: 'Restore a removed post',
      description: `${MODERATOR} The removed post becomes \`published\`, or \`pending\` when the space requires review and its author does not hold \`communities:moderate\` on the community. Emits \`discussion.post.published\`, or \`discussion.post.updated\` when it is held for review. ${RETURNS} 409 when the post is not removed.`,
      params: PostIdParam,
      response: { 200: PostDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.restore(req.params.postId, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/pin',
    schema: {
      operationId: 'pinPost',
      tags,
      summary: 'Pin a post',
      description: `${MODERATOR} Pinned posts lead the \`pinned\` sort of the post list. Emits \`discussion.post.updated\`; pinning a pinned post changes nothing. ${RETURNS} 409 when the post is removed.`,
      params: PostIdParam,
      response: { 200: PostDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.pin(req.params.postId, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/unpin',
    schema: {
      operationId: 'unpinPost',
      tags,
      summary: 'Unpin a post',
      description: `${MODERATOR} Emits \`discussion.post.updated\`; unpinning a post that is not pinned changes nothing. ${RETURNS} 409 when the post is removed.`,
      params: PostIdParam,
      response: { 200: PostDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.unpin(req.params.postId, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/comments/close',
    schema: {
      operationId: 'closePostComments',
      tags,
      summary: 'Close comments on a post',
      description: `${MODERATOR} Sets \`commentsClosed\` to true: nobody can comment on the post until comments are opened again, whatever the space's setting. Emits \`discussion.post.updated\`. ${RETURNS} 409 when the post is removed.`,
      params: PostIdParam,
      response: { 200: PostDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.closeComments(req.params.postId, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/comments/open',
    schema: {
      operationId: 'openPostComments',
      tags,
      summary: 'Open comments on a post',
      description: `${MODERATOR} Sets \`commentsClosed\` to false: comments are open on the post, whatever the space's setting. Emits \`discussion.post.updated\`. ${RETURNS} 409 when the post is removed.`,
      params: PostIdParam,
      response: { 200: PostDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.openComments(req.params.postId, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/posts/:postId/reaction-policy',
    schema: {
      operationId: 'setPostReactionPolicy',
      tags,
      summary: 'Turn reactions on or off for a post',
      description: `${MODERATOR} Sets \`reactionsEnabled\`, which overrides the space's reactions setting for this post. Emits \`discussion.post.updated\`. ${RETURNS} 409 when the post is removed.`,
      params: PostIdParam,
      body: SetPostReactions,
      response: { 200: PostDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.setReactions(req.params.postId, req.body.enabled, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/posts/:postId/reaction',
    schema: {
      operationId: 'setPostReaction',
      tags,
      summary: 'React to a post',
      description: `For anyone who can read the post (404 otherwise). Replaces any reaction the caller already had. Emits \`discussion.post.reaction.added\` when it is the caller's first reaction to the post. ${RETURNS} \`reactions\` and \`viewerReaction\` carry the new counts. 403 when reactions are off for the post.`,
      params: PostIdParam,
      body: SetReaction,
      response: { 200: PostDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.setReaction(req.params.postId, req.body.emoji, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/posts/:postId/reaction',
    schema: {
      operationId: 'clearPostReaction',
      tags,
      summary: 'Withdraw a reaction from a post',
      description: `For anyone who can read the post (404 otherwise). Removes the caller's reaction; harmless when they have none. ${RETURNS} \`reactions\` carries the new counts and \`viewerReaction\` is null. 403 when reactions are off for the post.`,
      params: PostIdParam,
      response: { 200: PostDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.setReaction(req.params.postId, null, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/posts/:postId/subscription',
    schema: {
      operationId: 'setPostSubscription',
      tags,
      summary: 'Follow or mute a post, or clear either',
      description:
        'For anyone who can read the post (404 otherwise). `following` notifies the caller of its new comments. `muted` stops its activity notifying the caller, until `mutedUntil` when given; mentions and actions on the caller still notify. `none` clears both. The `subscription` field of the post shows the result.',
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
    url: '/api/posts/:postId/bookmark',
    schema: {
      operationId: 'bookmarkPost',
      tags,
      summary: 'Bookmark a post',
      description:
        'For anyone who can read the post (404 otherwise). The post then shows `bookmarked: true` and is kept by `bookmarked=true` on the post list. Bookmarking a bookmarked post changes nothing.',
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
    url: '/api/posts/:postId/bookmark',
    schema: {
      operationId: 'unbookmarkPost',
      tags,
      summary: 'Remove the bookmark on a post',
      description:
        'For anyone who can read the post (404 otherwise). Harmless when the caller has not bookmarked it.',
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
    url: '/api/posts/:postId/flags',
    schema: {
      operationId: 'flagPost',
      tags,
      summary: 'Flag a post for the moderators',
      description:
        "For anyone who can read the post (404 otherwise). Raises one open flag per person on a post: it shows in the community's flag list, and emits `discussion.post.reported`. Flagging a post while the caller's flag on it is open changes nothing and emits nothing; once that flag is resolved, a new flag is raised. Returns the post as `getPost` reads it afterwards.",
      params: PostIdParam,
      body: FlagReason,
      response: { 200: PostDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.flag(req.params.postId, req.body.reason, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/flags/resolve',
    schema: {
      operationId: 'resolvePostFlags',
      tags,
      summary: 'Dismiss the open flags on a post',
      description: `${MODERATOR} Closes every open flag on the post as \`dismissed\`, leaves the post up, and emits \`discussion.post.flags.resolved\`. With no open flag, nothing changes and no event follows. ${RETURNS}`,
      params: PostIdParam,
      body: ResolvePostFlags,
      response: { 200: PostDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await posts.resolveFlags(req.params.postId, req.body.resolution, actor);
      return queries.posts.getPost(req.params.postId, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/flags',
    schema: {
      operationId: 'listFlags',
      tags: ['Communities'],
      summary: 'List the flagged items of a community',
      description:
        'Requires `communities:moderate` on the community (403 otherwise), as a member of it: a holder of `communities:read` on it, or of an active grant to it while it is published (404 otherwise). One row per item with at least one open flag: a post, a comment on a post or a chat message of the community. Each row carries every open flag on the item, oldest first, with who raised it, why and when; `flaggedAt`, when the oldest was raised; the item with its author and their badge and the people its body mentions; and where the item is: the space of a post or comment, the chat of a message. A message comes with its text and files also when its sender deleted it, and a comment with its text also when it is removed. A post the caller cannot read, and a comment on such a post, is left out. Filter with `type`, `spaceId` and `itemId`. The order is fixed: by `flaggedAt`, oldest first. `total` and `counts` count flagged items, not flags. 404 when the community does not exist.',
      params: CommunityIdParam,
      querystring: FlagsQuery,
      response: { 200: FlagsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return queries.flags.listFlags(req.params.communityId, req.query, actor);
    },
  });
}
