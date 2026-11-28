import {
  CommunityChatParam,
  CommunityCommentParam,
  CommunityIdParam,
  CommunityMessageParam,
  CommunityPostParam,
  ModerationItemsQuery,
  ResolveMessageFlags,
  ResolvePostFlags,
} from '../../schemas/index.js';
import { defineTool, type Tool } from '../tool.js';

export const communityModerationTools: Tool[] = [
  defineTool({
    name: 'list_moderation_items',
    title: 'List moderation items',
    description:
      'Page through what awaits moderation in a community, oldest first: posts awaiting review and posts, comments and messages with open flags, each with its author and flags. Filter by space or kind (pending_post, flagged_post, flagged_comment, flagged_message) and search their text. get_community_summary gives the counts.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: ModerationItemsQuery.extend(CommunityIdParam.shape),
    call: ({ communityId, ...query }, { container, caller }) =>
      container.moderation.listItems(communityId, query, caller.actor),
  }),
  defineTool({
    name: 'get_community_summary',
    title: 'Get community summary',
    description:
      "One community's spaces (how many; needs communities:read or communities:moderate), members (how many people have active access, directly or through a bundle; needs access:read) and moderation (for a moderator who is a member: in each space they can open, how many posts await review and how many posts and comments carry open flags, and how many messages carry open flags). A part the caller cannot read is null.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommunityIdParam,
    call: ({ communityId }, { container, caller }) =>
      container.reporting.admin.communitySummary(communityId, caller.actor),
  }),
  defineTool({
    name: 'approve_post',
    title: 'Approve post',
    description: 'Publish a post that is awaiting review.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: CommunityPostParam,
    call: ({ communityId, postId }, { container, caller }) =>
      container.posts.approve(postId, communityId, caller.actor),
  }),
  defineTool({
    name: 'dismiss_post_flags',
    title: 'Dismiss post flags',
    description: 'Close every open flag on a post and leave it up.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: ResolvePostFlags.extend(CommunityPostParam.shape),
    call: ({ communityId, postId, resolution }, { container, caller }) =>
      container.posts.resolveFlags(postId, resolution, communityId, caller.actor),
  }),
  defineTool({
    name: 'remove_post',
    title: 'Remove post',
    description:
      'Take a published or pending post down and resolve its open flags as removed. restore_post brings it back.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: CommunityPostParam,
    call: ({ communityId, postId }, { container, caller }) =>
      container.posts.remove(postId, communityId, caller.actor),
  }),
  defineTool({
    name: 'restore_post',
    title: 'Restore post',
    description: 'Put a removed post back up.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: CommunityPostParam,
    call: ({ communityId, postId }, { container, caller }) =>
      container.posts.restore(postId, communityId, caller.actor),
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
