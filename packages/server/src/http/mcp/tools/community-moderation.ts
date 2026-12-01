import {
  CommunityChatParam,
  CommunityCommentParam,
  CommunityIdParam,
  CommunityMessageParam,
  FlagsPage,
  FlagsQuery,
  PostDetail,
  PostIdParam,
  PostsPage,
  PostsQuery,
  ResolveMessageFlags,
  ResolvePostFlags,
} from '../../schemas/index.js';
import { defineTool, type Tool } from '../tool.js';

export const communityModerationTools: Tool[] = [
  defineTool({
    name: 'list_flags',
    title: 'List flags',
    description:
      'Page through the open flags of a community: one row per open flag on a post, on a comment on a post or on a chat message. Each row has who raised the flag, why and when, the flagged item with its author, and the space or chat it is in. Items come in the order they were first flagged, oldest first, with all the open flags of an item next to each other. Filter by type (post, comment or message) or by spaceId. counts gives how many posts, comments and messages carry an open flag. Needs communities:moderate on the community, as a member of it.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: FlagsQuery.extend(CommunityIdParam.shape),
    output: FlagsPage,
    call: ({ communityId, ...query }, { container, caller }) =>
      container.queries.flags.listFlags(communityId, query, caller.actor),
  }),
  defineTool({
    name: 'list_posts',
    title: 'List posts',
    description:
      "Page through the posts of a community in the spaces the caller can open: published posts, the caller's own posts in every status and, with communities:moderate on the community, pending and removed posts. Each post comes with its space, author, reaction counts, comment count, mentions and, for a moderator, its open flags. Filter by status (status=pending lists the posts awaiting review), spaceId, topicId, author (me or an org user id), bookmarked or flagged (flagged needs communities:moderate). Sort by pinned (default), publishedAt, createdAt, bookmarkedAt or flaggedAt, with - in front for the reverse order. For a member of the community.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: PostsQuery.extend(CommunityIdParam.shape),
    output: PostsPage,
    call: ({ communityId, ...query }, { container, caller }) =>
      container.queries.posts.listPosts(communityId, query, caller.actor),
  }),
  defineTool({
    name: 'get_post',
    title: 'Get post',
    description:
      'One post by its id, in the shape of a list_posts row. Readable by its author in any status, by anyone who can open its space while it is published, and with communities:moderate on the community while it is pending or removed.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: PostIdParam,
    output: PostDetail,
    call: ({ postId }, { container, caller }) =>
      container.queries.posts.getPost(postId, caller.actor),
  }),
  defineTool({
    name: 'get_message_moderation_queue',
    title: 'Get message moderation queue',
    description:
      "The messages in a community's chats with open flags, with the flags and the chat each is in. Holds at most the 100 oldest open flags.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommunityIdParam,
    call: ({ communityId }, { container, caller }) =>
      container.chats.messageQueue(communityId, caller.actor),
  }),
  defineTool({
    name: 'approve_post',
    title: 'Approve post',
    description:
      'Publish a post that is awaiting review. Needs communities:moderate on its community. Returns the post as get_post reads it afterwards.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: PostIdParam,
    output: PostDetail,
    call: async ({ postId }, { container, caller }) => {
      await container.posts.approve(postId, caller.actor);
      return container.queries.posts.getPost(postId, caller.actor);
    },
  }),
  defineTool({
    name: 'dismiss_post_flags',
    title: 'Dismiss post flags',
    description:
      'Close every open flag on a post and leave it up. Needs communities:moderate on its community.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: ResolvePostFlags.extend(PostIdParam.shape),
    call: ({ postId, resolution }, { container, caller }) =>
      container.posts.resolveFlags(postId, resolution, caller.actor),
  }),
  defineTool({
    name: 'remove_post',
    title: 'Remove post',
    description:
      "Take a published or pending post down. Needs communities:moderate on its community, or to be its author; removing someone else's post resolves its open flags as removed. restore_post brings it back. Returns the post as get_post reads it afterwards.",
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: PostIdParam,
    output: PostDetail,
    call: async ({ postId }, { container, caller }) => {
      await container.posts.remove(postId, caller.actor);
      return container.queries.posts.getPost(postId, caller.actor);
    },
  }),
  defineTool({
    name: 'restore_post',
    title: 'Restore post',
    description:
      'Put a removed post back up: published, or pending when the space requires review and its author does not moderate the community. Needs communities:moderate on its community. Returns the post as get_post reads it afterwards.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: PostIdParam,
    output: PostDetail,
    call: async ({ postId }, { container, caller }) => {
      await container.posts.restore(postId, caller.actor);
      return container.queries.posts.getPost(postId, caller.actor);
    },
  }),
  defineTool({
    name: 'dismiss_post_comment_flags',
    title: 'Dismiss post comment flags',
    description: 'Close every open flag on a comment on a post and leave it up.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: CommunityCommentParam,
    call: ({ communityId, commentId }, { container, caller }) =>
      container.discussion.resolveReports(commentId, { communityId }, caller.actor),
  }),
  defineTool({
    name: 'remove_post_comment',
    title: 'Remove post comment',
    description:
      'Hide a comment on a post and resolve its open flags as removed. restore_post_comment brings it back.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: CommunityCommentParam,
    call: ({ communityId, commentId }, { container, caller }) =>
      container.discussion.remove(commentId, { communityId }, caller.actor),
  }),
  defineTool({
    name: 'restore_post_comment',
    title: 'Restore post comment',
    description: 'Publish a removed comment on a post again.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: CommunityCommentParam,
    call: ({ communityId, commentId }, { container, caller }) =>
      container.discussion.restore(commentId, { communityId }, caller.actor),
  }),
  defineTool({
    name: 'dismiss_message_flags',
    title: 'Dismiss message flags',
    description: 'Close every open flag on a chat message and leave it up.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: ResolveMessageFlags.extend(CommunityMessageParam.shape),
    call: ({ communityId, messageId, resolution }, { container, caller }) =>
      container.chats.resolveMessageFlags(messageId, resolution, communityId, caller.actor),
  }),
  defineTool({
    name: 'lock_chat',
    title: 'Lock chat',
    description:
      'Stop everyone sending or editing messages in a chat until it is unlocked. Its open message flags are resolved as locked.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: CommunityChatParam,
    call: ({ communityId, chatId }, { container, caller }) =>
      container.chats.lock(chatId, communityId, caller.actor),
  }),
  defineTool({
    name: 'unlock_chat',
    title: 'Unlock chat',
    description: 'Let the participants of a locked chat send messages again.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: CommunityChatParam,
    call: ({ communityId, chatId }, { container, caller }) =>
      container.chats.unlock(chatId, communityId, caller.actor),
  }),
];
