import {
  CommentIdParam,
  CommentsPage,
  CommentsQuery,
  CommentDetail,
  CreateComment,
  DiscussionActivityParam,
  PostIdParam,
  ResolveCommentFlags,
} from '../../schemas/index.js';
import { defineTool, type Tool } from '../tool.js';

const RETURNS = 'Returns the comment as it reads afterwards.';
const MODERATOR =
  'Needs courses:moderate on the course of a comment on an activity, or communities:moderate on the community of a comment on a post.';

export const commentTools: Tool[] = [
  defineTool({
    name: 'list_comments',
    title: 'List comments',
    description:
      'Page through the comments you moderate: those on the activities of the courses you hold courses:moderate on and on the posts you can see in the communities you hold communities:moderate on, in every status. Each comment comes with its author and their badge, the activity and course or the post, space and community it is on, its body and mentions (also when removed), reaction counts and its open flags with who raised each, oldest first. A reply names its top-level comment in parentId. counts holds how many matching comments are pending, published, removed and flagged, whatever status and flagged are. Filter by search (text in the body), status, flagged (true: at least one open flag; false: none), courseId, communityId, activityId or orgUserId (the author). Sort by createdAt, updatedAt, status or title, with - in front for descending; newest first by default. Needs courses:moderate or communities:moderate somewhere.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommentsQuery,
    output: CommentsPage,
    call: (input, { container, caller }) =>
      container.queries.comments.listComments(input, caller.actor),
  }),
  defineTool({
    name: 'create_activity_comment',
    title: 'Comment on an activity',
    description: `Write a comment on an activity as yourself, or a reply when parentId names a published top-level comment on the same activity. Needs courses:read on the course, or a grant that opens it while the course and the activity are published, and discussion on for the activity. The comment waits for review when the course requires it and you do not hold courses:moderate there. ${RETURNS}`,
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateComment.extend(DiscussionActivityParam.shape),
    output: CommentDetail,
    call: async ({ activityId, parentId, body }, { container, caller }) => {
      const commentId = await container.discussion.postComment(
        { activityId, parentId, body },
        caller.actor,
      );
      return container.queries.comments.getComment(commentId, caller.actor);
    },
  }),
  defineTool({
    name: 'create_post_comment',
    title: 'Comment on a post',
    description: `Write a comment on a published post as yourself, or a reply when parentId names a published top-level comment on the same post. Needs to see the post, and its comments open. ${RETURNS}`,
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateComment.extend(PostIdParam.shape),
    output: CommentDetail,
    call: async ({ postId, parentId, body }, { container, caller }) => {
      const commentId = await container.discussion.postComment(
        { postId, parentId, body },
        caller.actor,
      );
      return container.queries.comments.getComment(commentId, caller.actor);
    },
  }),
  defineTool({
    name: 'approve_comment',
    title: 'Approve comment',
    description: `Publish a comment that is awaiting review. Refused when it is not pending. ${MODERATOR} ${RETURNS}`,
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: CommentIdParam,
    output: CommentDetail,
    call: async ({ commentId }, { container, caller }) => {
      await container.discussion.approve(commentId, caller.actor);
      return container.queries.comments.getComment(commentId, caller.actor);
    },
  }),
  defineTool({
    name: 'restore_comment',
    title: 'Restore comment',
    description: `Publish a removed comment again. A comment that is not removed stays as it is. ${MODERATOR} ${RETURNS}`,
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: CommentIdParam,
    output: CommentDetail,
    call: async ({ commentId }, { container, caller }) => {
      await container.discussion.restore(commentId, caller.actor);
      return container.queries.comments.getComment(commentId, caller.actor);
    },
  }),
  defineTool({
    name: 'remove_comment',
    title: 'Remove comment',
    description: `Take a comment down and resolve its open flags as removed; restore_comment brings it back. For the comment's author, who leaves its flags open, or a moderator: ${MODERATOR} ${RETURNS}`,
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: CommentIdParam,
    output: CommentDetail,
    call: async ({ commentId }, { container, caller }) => {
      await container.discussion.remove(commentId, caller.actor);
      return container.queries.comments.getComment(commentId, caller.actor);
    },
  }),
  defineTool({
    name: 'resolve_comment_flags',
    title: 'Dismiss comment flags',
    description: `Close every open flag on a comment and leave its status as it is. ${MODERATOR} ${RETURNS}`,
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: ResolveCommentFlags.extend(CommentIdParam.shape),
    output: CommentDetail,
    call: async ({ commentId, resolution }, { container, caller }) => {
      await container.discussion.resolveFlags(commentId, resolution, caller.actor);
      return container.queries.comments.getComment(commentId, caller.actor);
    },
  }),
];
