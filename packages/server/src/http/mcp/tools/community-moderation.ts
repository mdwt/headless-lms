import {
  ChatIdParam,
  CommunityIdParam,
  FlagsPage,
  FlagsQuery,
  MessageDetail,
  MessageIdParam,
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
    title: 'List flagged items',
    description:
      'Page through the flagged items of a community: one row per post, comment on a post or chat message with at least one open flag. Each row has every open flag on the item, oldest first, with who raised it, why and when; flaggedAt, when the oldest was raised; the item with its author and the people it mentions; and the space or chat it is in. Items come in the order they were first flagged, oldest first. Filter by type (post, comment or message), spaceId or itemId (one item). total and counts count flagged items, not flags. Needs communities:moderate on the community, as a member of it.',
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
      "Page through the posts of a community in the spaces the caller can open: published posts, the caller's own posts in every status and, with communities:moderate on the community, pending and removed posts. Each post comes with its space, author, reaction counts, comment count and mentions; a moderator reads its flags through list_flags. Filter by status (status=pending lists the posts awaiting review), spaceId, topicId, author (me or an org user id), bookmarked or flagged (flagged needs communities:moderate). Sort by pinned (default), publishedAt, createdAt, bookmarkedAt or flaggedAt (needs communities:moderate), with - in front for the reverse order. For a member of the community.",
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
    name: 'resolve_post_flags',
    title: 'Dismiss post flags',
    description:
      'Close every open flag on a post and leave it up. Needs communities:moderate on its community. Returns the post as get_post reads it afterwards.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: ResolvePostFlags.extend(PostIdParam.shape),
    output: PostDetail,
    call: async ({ postId, resolution }, { container, caller }) => {
      await container.posts.resolveFlags(postId, resolution, caller.actor);
      return container.queries.posts.getPost(postId, caller.actor);
    },
  }),
  defineTool({
    name: 'remove_post',
    title: 'Remove post',
    description:
      "Take a published or pending post down. Needs communities:moderate on its community, or to be its author; removing someone else's post resolves its open flags as removed. restore_post brings it back. Returns the post as get_post reads it afterwards. The caller's own draft or scheduled post is deleted for good instead and nothing is returned.",
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: PostIdParam,
    output: PostDetail,
    call: async ({ postId }, { container, caller }) => {
      const removed = await container.posts.remove(postId, caller.actor);
      return removed ? container.queries.posts.getPost(postId, caller.actor) : undefined;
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
    name: 'resolve_message_flags',
    title: 'Dismiss message flags',
    description:
      "Resolve every open flag on a chat message as dismissed and leave the message up. Needs communities:moderate on the message's community. Returns the message as it reads afterwards, which a moderator can read without being in the chat.",
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: ResolveMessageFlags.extend(MessageIdParam.shape),
    output: MessageDetail,
    call: async ({ messageId, resolution }, { container, caller }) => {
      await container.chats.resolveMessageFlags(messageId, resolution, caller.actor);
      return container.queries.chats.getMessage(messageId, caller.actor);
    },
  }),
  defineTool({
    name: 'lock_chat',
    title: 'Lock chat',
    description:
      "Stop everyone sending or editing messages in a chat until it is unlocked. The open flags on its messages are resolved as locked. Locking a locked chat changes nothing. Needs communities:moderate on the chat's community. Returns nothing.",
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: ChatIdParam,
    call: async ({ chatId }, { container, caller }) => {
      await container.chats.lock(chatId, caller.actor);
    },
  }),
  defineTool({
    name: 'unlock_chat',
    title: 'Unlock chat',
    description:
      "Let the participants of a locked chat send and edit messages again. Flags resolved by the lock stay resolved. Needs communities:moderate on the chat's community. Returns nothing.",
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: ChatIdParam,
    call: async ({ chatId }, { container, caller }) => {
      await container.chats.unlock(chatId, caller.actor);
    },
  }),
];
