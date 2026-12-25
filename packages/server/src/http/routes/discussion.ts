import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  ActivityCommentsPage,
  CommentIdParam,
  CommentsPage,
  CommentsQuery,
  CommentThreadsQuery,
  CommentDetail,
  CreateComment,
  DiscussionActivityParam,
  EditComment,
  FlagComment,
  PostCommentsPage,
  PostIdParam,
  ResolveCommentFlags,
  SetReaction,
  refusals,
} from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

const COMMENT =
  'the comment as `getComment` reads it afterwards: its author with their badge, the activity or post it is on, reaction counts with your own reaction and the people it mentions; a removed comment comes without its body';
const REACH =
  '404 when the organization has no such comment, when it is on a post you cannot see or on an activity whose course you cannot open (an unpublished course or activity opens only to `courses:read`), or when it awaits review and you are neither its author nor a moderator of it.';
const MODERATOR =
  'Needs `courses:moderate` on the course for a comment on an activity, or `communities:moderate` on the community for a comment on a post; 403 without it.';

export async function discussionRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const discussion = container.discussion;
  const queries = container.queries.comments;
  const tags = ['Discussion'];

  r.route({
    method: 'GET',
    url: '/api/comments',
    schema: {
      operationId: 'listComments',
      tags,
      summary: 'List the comments you moderate',
      description:
        'Requires `courses:moderate` or `communities:moderate`, on the organization or on at least one course or community; 403 without either. Returns a page of the comments on the activities of the courses you hold `courses:moderate` on and on the posts you can see in the communities you hold `communities:moderate` on, in every status. Each row joins the author with their badge, the activity and course or the post, space and community the comment is on, the reaction counts with your own reaction, the people it mentions and its open flags with who raised each, oldest first. A removed comment keeps its body and mentions here; this list is where a moderator reads them. The filters `search`, `status`, `flagged`, `courseId`, `communityId`, `activityId` and `orgUserId` are combined and apply before paging. `sort` lists the sort keys; the default is `-createdAt`, newest first. `counts` holds the totals per status and with an open flag. 400 when a query parameter is invalid.',
      querystring: CommentsQuery,
      response: { 200: CommentsPage, ...refusals(400, 403) },
    },
    handler: async (req) => queries.listComments(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/activities/:activityId/comments',
    schema: {
      operationId: 'listActivityComments',
      tags,
      summary: "List an activity's comments",
      description:
        "For anyone who can open the activity: with `courses:read` on its course, or through an active grant when the course and the activity are published. 404 when the organization has no such activity or you cannot open it. Returns a page of comment threads with `config`, the activity's resolved comment settings. Rows come in thread order: top-level comments oldest first, each followed by its replies oldest first; a reply names its top-level comment in `parentId`. `page` and `pageSize` count top-level comments, as does `total`. Each row joins the author with their badge on the course, the activity and course, the reaction counts with your own reaction, and the people it mentions. A comment awaiting review is listed for its author and for holders of `courses:moderate` on the course only. A removed top-level comment is listed without its body while it has a reply you can see, and not at all otherwise; a removed reply is not listed. The page is empty while `config.enabled` is false. 400 when a query parameter is invalid. 403 when you have not accepted your invitation to the organization.",
      params: DiscussionActivityParam,
      querystring: CommentThreadsQuery,
      response: { 200: ActivityCommentsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) =>
      queries.listActivityComments(
        req.params.activityId,
        req.query,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'POST',
    url: '/api/activities/:activityId/comments',
    schema: {
      operationId: 'createActivityComment',
      tags,
      summary: 'Comment on an activity',
      description: `For anyone who can open the activity: with \`courses:read\` on its course, or through an active grant when the course and the activity are published. Creates a top-level comment, or a reply when \`parentId\` is given, and emits \`discussion.comment.created\`. The comment is created \`pending\` when the course requires review and you do not hold \`courses:moderate\` on it, and \`published\` otherwise. Returns ${COMMENT}. 400 when the body is invalid. 403 when discussion is off for the activity, when replies are off for the course, or when \`parentId\` names a reply or a comment that is not published. 404 when the organization has no such activity, when you cannot open it, or when \`parentId\` names no comment on it.`,
      params: DiscussionActivityParam,
      body: CreateComment,
      response: { 201: CommentDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const commentId = await discussion.postComment(
        { activityId: req.params.activityId, parentId: req.body.parentId, body: req.body.body },
        actor,
      );
      return reply.code(201).send(await queries.getComment(commentId, actor));
    },
  });

  r.route({
    method: 'GET',
    url: '/api/posts/:postId/comments',
    schema: {
      operationId: 'listPostComments',
      tags: ['Posts'],
      summary: "List a post's comments",
      description:
        'For anyone who can see the post: they can open its space, and the post is published, or theirs, or they hold `communities:moderate` on the community and it is pending or removed. 404 when the organization has no such post or you cannot see it. Returns a page of comment threads. Rows come in thread order: top-level comments oldest first, each followed by its replies oldest first; a reply names its top-level comment in `parentId`. `page` and `pageSize` count top-level comments, as does `total`. Each row joins the author with their badge on the community, the post with its space and community, the reaction counts with your own reaction, and the people it mentions. A comment awaiting review is listed for its author and for holders of `communities:moderate` on the community only. A removed top-level comment is listed without its body while it has a reply you can see, and not at all otherwise; a removed reply is not listed. 400 when a query parameter is invalid. 403 when you have not accepted your invitation to the organization.',
      params: PostIdParam,
      querystring: CommentThreadsQuery,
      response: { 200: PostCommentsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) =>
      queries.listPostComments(req.params.postId, req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/posts/:postId/comments',
    schema: {
      operationId: 'createPostComment',
      tags: ['Posts'],
      summary: 'Comment on a post',
      description: `For anyone who can see the post. Creates a published top-level comment, or a reply when \`parentId\` is given, and emits \`discussion.comment.created\`. Returns ${COMMENT}. 400 when the body is invalid. 403 when comments are closed on the post, or when \`parentId\` names a reply or a comment that is not published. 404 when the organization has no such post, you cannot see it, or \`parentId\` names no comment on it. 409 when the post is not published.`,
      params: PostIdParam,
      body: CreateComment,
      response: { 201: CommentDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const commentId = await discussion.postComment(
        { postId: req.params.postId, parentId: req.body.parentId, body: req.body.body },
        actor,
      );
      return reply.code(201).send(await queries.getComment(commentId, actor));
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/comments/:commentId',
    schema: {
      operationId: 'editComment',
      tags,
      summary: 'Edit your own comment',
      description: `Author only; a moderator cannot edit someone else's comment. Replaces the body, sets \`editedAt\` when the text changed, records the people it now mentions and emits \`discussion.comment.updated\`. Returns ${COMMENT}. 400 when the body is invalid. 403 when you are not the author, when the comment is removed, or when discussion is off for the activity or comments are closed on the post. ${REACH} 409 when the comment was removed, restored or approved while you were editing it.`,
      params: CommentIdParam,
      body: EditComment,
      response: { 200: CommentDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await discussion.edit(req.params.commentId, req.body.body, actor);
      return queries.getComment(req.params.commentId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/comments/:commentId/remove',
    schema: {
      operationId: 'removeComment',
      tags,
      summary: 'Remove a comment',
      description: `For the author, and for a holder of \`courses:moderate\` on the course of a comment on an activity or \`communities:moderate\` on the community of a comment on a post; 403 for anyone else. Sets the status to \`removed\`, records who removed it and emits \`discussion.comment.removed\`. When someone other than the author removes it, its open flags are resolved as \`removed\` and \`discussion.comment.flags.resolved\` is emitted. Removing a removed comment changes nothing. Returns ${COMMENT}. ${REACH}`,
      params: CommentIdParam,
      response: { 200: CommentDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await discussion.remove(req.params.commentId, actor);
      return queries.getComment(req.params.commentId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/comments/:commentId/restore',
    schema: {
      operationId: 'restoreComment',
      tags,
      summary: 'Restore a removed comment',
      description: `${MODERATOR} Sets a removed comment back to \`published\`, clears who removed it and emits \`discussion.comment.restored\`. Restoring a comment that is not removed changes nothing. Returns ${COMMENT}. ${REACH}`,
      params: CommentIdParam,
      response: { 200: CommentDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await discussion.restore(req.params.commentId, actor);
      return queries.getComment(req.params.commentId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/comments/:commentId/approve',
    schema: {
      operationId: 'approveComment',
      tags,
      summary: 'Publish a comment awaiting review',
      description: `${MODERATOR} Sets a pending comment to \`published\` and emits \`discussion.comment.published\`, naming the people it mentions. Returns ${COMMENT}. ${REACH} 409 when the comment is not awaiting review.`,
      params: CommentIdParam,
      response: { 200: CommentDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await discussion.approve(req.params.commentId, actor);
      return queries.getComment(req.params.commentId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/comments/:commentId/reaction',
    schema: {
      operationId: 'setCommentReaction',
      tags,
      summary: 'Set your reaction on a comment',
      description: `For anyone who can read the comment. Sets your reaction, in place of any you had, and emits \`discussion.comment.reaction.added\` when you had none. Returns ${COMMENT}. 400 when the body is invalid. 403 when reactions are off for the course or post, when discussion is off for the activity, or when the comment is removed. ${REACH}`,
      params: CommentIdParam,
      body: SetReaction,
      response: { 200: CommentDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await discussion.setReaction(req.params.commentId, req.body.emoji, actor);
      return queries.getComment(req.params.commentId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/comments/:commentId/reaction',
    schema: {
      operationId: 'clearCommentReaction',
      tags,
      summary: 'Withdraw your reaction from a comment',
      description: `For anyone who can read the comment. Deletes your reaction, also while reactions are off; nothing changes when you had none. Returns ${COMMENT}. 403 when discussion is off for the activity, or when the comment is removed. ${REACH}`,
      params: CommentIdParam,
      response: { 200: CommentDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await discussion.setReaction(req.params.commentId, null, actor);
      return queries.getComment(req.params.commentId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/comments/:commentId/flags',
    schema: {
      operationId: 'flagComment',
      tags,
      summary: 'Flag a comment for the moderators',
      description: `For anyone who can read the comment. Records your flag with its reason and emits \`discussion.comment.reported\`; the comment's status does not change. A person has one open flag per comment: flagging it again while theirs is open changes nothing and emits nothing; once theirs is resolved, a new flag is recorded. Returns ${COMMENT}. A moderator reads the flags through \`listComments\` or \`listFlags\`. 400 when the body is invalid. 403 when discussion is off for the activity. ${REACH}`,
      params: CommentIdParam,
      body: FlagComment,
      response: { 200: CommentDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await discussion.flag(req.params.commentId, req.body.reason, actor);
      return queries.getComment(req.params.commentId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/comments/:commentId/flags/resolve',
    schema: {
      operationId: 'resolveCommentFlags',
      tags,
      summary: 'Dismiss the open flags on a comment',
      description: `${MODERATOR} Closes every open flag on the comment with the given resolution and leaves the comment's status as it is. Emits \`discussion.comment.flags.resolved\` when there was an open flag; with none, nothing changes and no event follows. Returns ${COMMENT}. 400 when the body is invalid. ${REACH}`,
      params: CommentIdParam,
      body: ResolveCommentFlags,
      response: { 200: CommentDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await discussion.resolveFlags(req.params.commentId, req.body.resolution, actor);
      return queries.getComment(req.params.commentId, actor);
    },
  });
}
